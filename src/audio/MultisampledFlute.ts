/**
 * Flûte multi-échantillonnée : chaque note joue un véritable enregistrement choisi par hauteur,
 * nuance, articulation et durée (`fluteLibrary.ts`). Pas d'oscillateur, pas de souffle ni de vibrato
 * ajoutés, pas d'égalisation : attaque, souffle, vibrato et timbre sont ceux du flûtiste.
 *
 * Seuls les nœuds natifs servent (AudioBufferSourceNode, GainNode, ConvolverNode) : ils tournent déjà
 * dans le fil audio du navigateur ; un AudioWorklet n'apporterait rien à une lecture d'échantillons.
 *
 * Les notes que l'utilisateur a enregistrées dans « Ma flûte » restent prioritaires et sont jouées
 * par l'ancien lecteur (`SampledFlute`), avec tous leurs réglages.
 */
import type { PianoNote } from "../lib/accompaniment";
import { releaseFor } from "../lib/fluteExpression";
import { REVERB_DRY, REVERB_WET } from "../lib/roomImpulse";
import { chooseSource, emitDiagnostic, type FlutePlayer, roomImpulse, sampleGain, type SampledFlute, softClipCurve } from "../lib/sampler";
import { dynamicGain, type ScheduledNote } from "../lib/synth";
import { chooseTake, describeTake, equivalentTakes, type FluteTake, MAX_SHIFT, type NoteRequest, playbackRate, SLUR_SKIP } from "./fluteLibrary";
import { type LoadedTake, TakeStore } from "./takeStore";
import { VoiceManager } from "./VoiceManager";

/** Nuance par défaut (mf), 0–1. */
const DEFAULT_VELOCITY = 0.68;
/** Salle calculée : discrète, les prises contiennent déjà un peu de leur propre salle. */
const COMPUTED_WET = 0.16;
/** Fondu entre deux notes liées (s) : le temps d'un mouvement de doigts. */
export const SLUR_FADE = 0.045;

/** Note d'une partition, pour préparer ses prises avant de jouer. */
export interface PieceNote {
  midi: number;
  seconds: number;
  velocity?: number;
  gate?: number;
  slurred?: boolean;
}

const equalPower = (up: boolean) =>
  Float32Array.from({ length: 32 }, (_, i) => (up ? Math.sin : Math.cos)((Math.PI / 2) * (i / 31)));
const FADE_IN = equalPower(true);
const FADE_OUT = equalPower(false);

/** Durée sonnante : articulation écrite, sinon jeu habituel (comme l'ancien moteur). */
export function soundingFor(duration: number, gate: number | undefined, legato: boolean): number {
  return Math.max(0.06, duration * (gate ?? (legato ? 1 : 0.9)));
}

function requestFor(midi: number, sounding: number, slurredIn: boolean, velocity = DEFAULT_VELOCITY, gate?: number): NoteRequest {
  return { midi, sounding, slurredIn, velocity: Math.min(127, velocity * 127), staccato: gate !== undefined && gate <= 0.6 };
}

/**
 * Prises nécessaires à un morceau, sans rien charger d'autre (pur, testé). `speeds` : tempos à
 * prévoir (une note ralentie peut demander une autre prise).
 */
export function takesForPiece(takes: readonly FluteTake[], notes: readonly PieceNote[], speeds: number[] = [1]): FluteTake[] {
  const out = new Map<string, FluteTake>();
  const seen = new Set<string>();
  notes.forEach((n, i) => {
    const slurredIn = Boolean(notes[i - 1]?.slurred);
    for (const speed of speeds) {
      const sounding = soundingFor(n.seconds / speed, n.gate, Boolean(n.slurred));
      const req = requestFor(n.midi, sounding, slurredIn, n.velocity, n.gate);
      const key = `${n.midi} ${sounding.toFixed(2)} ${req.velocity.toFixed(0)} ${req.staccato} ${slurredIn}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const t of equivalentTakes(takes, req)) out.set(t.id, t);
    }
  });
  return [...out.values()];
}

export class MultisampledFlute implements FlutePlayer {
  readonly ctx: BaseAudioContext;
  readonly roomLoaded: boolean;
  private readonly output: AudioNode;
  private bus: GainNode;
  private readonly voices = new VoiceManager();
  private readonly turns = new Map<string, number>();

  constructor(
    private readonly store: TakeStore,
    ctx: BaseAudioContext,
    room?: AudioBuffer,
    /** Ancien lecteur, chargé seulement si « Ma flûte » contient des notes. */
    private readonly mine?: SampledFlute,
  ) {
    this.ctx = ctx;
    this.roomLoaded = room !== undefined;
    // Écrêtage doux des seules crêtes (au-delà de 0,8), sans gain automatique : la dynamique reste.
    const limiter = ctx.createWaveShaper();
    limiter.curve = softClipCurve();
    limiter.oversample = "4x";
    limiter.connect(ctx.destination);
    const reverb = ctx.createConvolver();
    reverb.buffer = room ?? roomImpulse(ctx, 1.8);
    const input = ctx.createGain();
    const dry = ctx.createGain();
    dry.gain.value = room ? REVERB_DRY : 1 - COMPUTED_WET;
    const wet = ctx.createGain();
    wet.gain.value = room ? REVERB_WET : COMPUTED_WET;
    input.connect(dry).connect(limiter);
    input.connect(reverb).connect(wet).connect(limiter);
    this.output = input;
    this.bus = this.newBus();
  }

  get usesMyFlute(): boolean {
    return this.mine?.usesMyFlute ?? false;
  }

  get recordedNotes(): number[] {
    return this.mine?.recordedNotes ?? [];
  }

  /** Vrai si la banque Philharmonia importée par l'utilisateur est utilisée. */
  get usesPhilharmonia(): boolean {
    return this.store.takes.some((t) => t.bank === "philharmonia");
  }

  /** Fichiers de la banque livrée, pour la mise en cache hors ligne. */
  get bundledFiles(): string[] {
    return this.store.takes.filter((t) => t.bank === "vsco").map((t) => t.id);
  }

  /** Nombre de notes en cours ou programmées. */
  get activeVoices(): number {
    return this.voices.count;
  }

  /** Charge les prises d'un morceau. Erreur si une note ne peut être jouée par aucune prise. */
  async prepare(notes: readonly PieceNote[], speeds: number[] = [1], onProgress?: (done: number, total: number) => void): Promise<void> {
    const played = notes.filter((n) => !this.playedByMine(n.midi));
    // la note précédente décide de l'entrée liée : on prépare la mélodie entière
    const needed = takesForPiece(this.store.takes, played.length === notes.length ? notes : [...played, ...notes], speeds);
    await this.store.loadAll(needed, onProgress);
    const available = this.store.available;
    const silent = played.find((n) => !available.some((t) => Math.abs(t.midi - n.midi) <= MAX_SHIFT));
    if (silent) throw new Error("Enregistrements de flûte indisponibles (première écoute hors ligne ?).");
  }

  async resume(): Promise<void> {
    if (this.ctx instanceof AudioContext && this.ctx.state !== "running") await this.ctx.resume();
  }

  schedule(notes: ScheduledNote[], lead = 0.12, at?: number, previous?: ScheduledNote): number {
    const t0 = at ?? this.ctx.currentTime + lead;
    const adjacent = (a: ScheduledNote, b: ScheduledNote) => Math.abs(b.start - (a.start + a.duration)) < 0.01;
    notes.forEach((n, i) => {
      const next = notes[i + 1];
      const prev = i === 0 ? previous : notes[i - 1];
      const slurred = n.slurred ?? (next !== undefined && adjacent(n, next));
      const slurredIn = prev !== undefined && (prev.slurred ?? adjacent(prev, n));
      this.note({ ...n, slurred }, t0, slurredIn, prev);
    });
    return t0;
  }

  play(midi: number, durationSec: number): void {
    this.note({ midi, start: 0, duration: durationSec, slurred: false }, this.ctx.currentTime + 0.05, false);
  }

  scheduleAt(notes: PianoNote[], t0: number, { origin = 0, until = Infinity, speed = 1, late = 0.01 } = {}): void {
    const now = this.ctx.currentTime;
    const convert = (n: PianoNote): ScheduledNote => ({
      midi: n.midi,
      start: Math.max((n.startSec - origin) / speed, now - t0),
      duration: n.seconds / speed,
      velocity: n.velocity,
      gate: n.gate,
      slurred: Boolean(n.slurred),
      accent: n.accent,
    });
    notes.forEach((n, i) => {
      if (n.startSec < origin - 1e-6 || n.startSec >= until - 1e-6) return;
      if (t0 + (n.startSec - origin) / speed < now - late) return;
      const prev = notes[i - 1];
      this.note(convert(n), t0, Boolean(prev?.slurred), prev && convert(prev));
    });
  }

  stop(): void {
    const old = this.bus;
    const now = this.ctx.currentTime;
    old.gain.cancelScheduledValues(now);
    old.gain.setValueAtTime(old.gain.value, now);
    old.gain.linearRampToValueAtTime(0, now + 0.06);
    this.voices.releaseAll(now, 0.06);
    setTimeout(() => old.disconnect(), 250);
    this.bus = this.newBus();
    this.mine?.stop();
  }

  close(): void {
    if (this.ctx instanceof AudioContext) void this.ctx.close();
  }

  private newBus(): GainNode {
    const bus = this.ctx.createGain();
    bus.connect(this.output);
    return bus;
  }

  private playedByMine(midi: number): boolean {
    return this.mine !== undefined && chooseSource(midi, this.mine.recordedNotes, [midi]).mine;
  }

  /** Meilleure prise déjà chargée ; si une meilleure existe, elle est chargée pour la prochaine fois. */
  private pick(req: NoteRequest): LoadedTake | undefined {
    const key = `${req.midi} ${Math.round(req.velocity / 12)}`;
    const turn = this.turns.get(key) ?? 0;
    this.turns.set(key, turn + 1);
    const ideal = chooseTake(this.store.takes, req, turn);
    const ready = ideal && this.store.get(ideal.id);
    if (ready) return ready;
    if (ideal) void this.store.load(ideal);
    const loaded = this.store.available;
    // au pire (tempo changé en route), une prise trop courte plutôt qu'un silence
    const fallback = chooseTake(loaded, req, turn) ?? chooseTake(loaded, { ...req, sounding: 0.1, slurredIn: false }, turn);
    return fallback && this.store.get(fallback.id);
  }

  private note(n: ScheduledNote, t0: number, slurredIn: boolean, prev?: ScheduledNote): void {
    if (this.mine && this.playedByMine(n.midi)) {
      this.mine.schedule([n], 0, t0, prev && { ...prev, slurred: slurredIn });
      return;
    }
    const c = this.ctx;
    const t = t0 + n.start;
    const legato = Boolean(n.slurred);
    const sounding = soundingFor(n.duration, n.gate, legato);
    // un accent se joue plus fort : la prise forte
    const velocity = n.velocity ?? DEFAULT_VELOCITY;
    const req = requestFor(n.midi, sounding, slurredIn, n.accent ? Math.max(velocity, 0.8) : velocity, n.gate);
    const loaded = this.pick(req);
    if (!loaded) return;
    const { take, buffer, onset, gain } = loaded;
    const rate = playbackRate(take, n.midi);
    const level = gain * sampleGain(n.midi) * dynamicGain(velocity);

    // Entrée : attaque réelle, un peu en avance pour que le son soit établi à l'heure ; liée : dans
    // le son établi, en fondu avec la note précédente.
    const lead = slurredIn ? SLUR_FADE / 2 : Math.min(0.05, (onset + take.ready * 0.5) / rate);
    const start = Math.max(c.currentTime, t - lead);
    const offset = slurredIn ? onset + take.ready + SLUR_SKIP : 0;
    const end = t + sounding;
    // Fin : fondu croisé vers la note liée, fin naturelle d'une prise détachée, sinon extinction.
    const natural = !legato && take.kind === "detachee" && start + (onset + take.end) / rate <= end + 0.12;
    const fadeAt = legato ? Math.max(start + SLUR_FADE, end - SLUR_FADE / 2) : Math.max(start + 0.02, end);
    const release = legato ? SLUR_FADE : releaseFor(sounding, n.gate, false);
    const stopAt = natural ? start + buffer.duration / rate : fadeAt + release + 0.02;

    const env = c.createGain();
    env.connect(this.bus);
    if (slurredIn) env.gain.setValueCurveAtTime(FADE_IN.map((v) => v * level), start, SLUR_FADE);
    else {
      // 4 ms : le fond de l'enregistrement ne démarre pas d'un coup ; l'attaque vient après
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(level, start + 0.004);
    }
    if (!natural) {
      if (legato) env.gain.setValueCurveAtTime(FADE_OUT.map((v) => v * level), Math.max(fadeAt, start + SLUR_FADE + 0.001), release);
      else {
        const from = Math.max(fadeAt, slurredIn ? start + SLUR_FADE + 0.001 : fadeAt);
        env.gain.setTargetAtTime(0, from, release / 5);
      }
    }
    const looped = this.playTake(loaded, env, start, offset, rate, stopAt, () => this.voices.ended(voice));
    const voice = {
      start,
      release: (at: number, fade: number) => {
        // le nœud a déjà ses automations : on éteint en aval
        const out = c.createGain();
        env.disconnect();
        env.connect(out).connect(this.bus);
        out.gain.setValueAtTime(1, at);
        out.gain.linearRampToValueAtTime(0, at + fade);
      },
    };
    this.voices.add(voice, c.currentTime);

    emitDiagnostic(() => ({
      at: t,
      now: c.currentTime,
      midi: n.midi,
      mine: false,
      sample: take.midi,
      ratio: rate,
      velocity: Math.min(127, velocity * 127),
      duration: sounding,
      loop: looped,
      synthVibrato: false,
      missing: this.usesMyFlute,
      source: describeTake(take),
      vibrato: take.kind === "vibrato" ? "vibrato du flûtiste" : "sans vibrato",
    }));
  }

  /**
   * Joue la prise jusqu'à `stopAt`. Plus longue que l'enregistrement : la partie tenue reprend, en
   * fondu enchaîné à puissance constante. Renvoie vrai dans ce cas.
   */
  private playTake(l: LoadedTake, out: AudioNode, start: number, offset: number, rate: number, stopAt: number, onEnd: () => void): boolean {
    const c = this.ctx;
    const heldEnd = l.onset + l.take.end;
    const from = Math.min(l.onset + l.take.ready + 0.3, l.onset + l.take.end * 0.4);
    const xf = Math.min(0.3, (heldEnd - from) / rate / 2.5);
    let looped = false;
    for (let at = start, pos = offset; ; ) {
      const segEnd = at + (heldEnd - pos) / rate;
      const more = l.take.kind !== "detachee" && stopAt > segEnd + 0.15 && segEnd - xf > at + (looped ? xf : 0);
      const src = c.createBufferSource();
      src.buffer = l.buffer;
      src.playbackRate.value = rate;
      let node: AudioNode = src;
      if (looped || more) {
        const fade = c.createGain();
        fade.gain.setValueAtTime(looped ? 0 : 1, at);
        if (looped) fade.gain.setValueCurveAtTime(FADE_IN, at, xf);
        if (more) fade.gain.setValueCurveAtTime(FADE_OUT, segEnd - xf + 0.0005, xf - 0.0005);
        node = src.connect(fade);
      }
      node.connect(out);
      src.start(at, pos);
      src.stop(more ? segEnd : stopAt);
      if (!more) {
        src.onended = onEnd;
        return looped;
      }
      at = segEnd - xf;
      pos = from;
      looped = true;
    }
  }
}
