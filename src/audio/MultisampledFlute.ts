/**
 * Flûte multi-échantillonnée : chaque note joue un véritable enregistrement choisi par hauteur,
 * nuance, articulation et durée (`fluteLibrary.ts`). Pas d'oscillateur, pas de souffle ni de vibrato
 * ajoutés : attaque, souffle, vibrato et fin de note sont ceux du flûtiste.
 *  - Départ : la prise est calée pour que le son s'entende à l'instant écrit.
 *  - Fin : on rejoint la vraie fin de la même prise, avec sa résonance.
 *  - Liaison : aucune banque ne contient de liaison enregistrée. Les deux prises passent ensemble
 *    d'une hauteur à l'autre, en phase, en 30 ms (durée des vraies liaisons mesurées : 20 ms en
 *    médiane, 70 ms au plus long), sans nouvelle attaque, avec le léger creux qu'ont les vraies
 *    liaisons (`slurDip`) ; phrase et vibrato continuent.
 *  - Phrasé : le volume suit la courbe calculée par `lib/phrasing.ts`, à l'intérieur des notes aussi.
 *
 * Seuls les nœuds natifs servent (AudioBufferSourceNode, GainNode, ConvolverNode) : ils tournent déjà
 * dans le fil audio du navigateur ; un AudioWorklet n'apporterait rien à une lecture d'échantillons.
 *
 * Les notes que l'utilisateur a enregistrées dans « Ma flûte » restent prioritaires et sont jouées
 * par l'ancien lecteur (`SampledFlute`), avec tous leurs réglages.
 */
import type { PianoNote } from "../lib/accompaniment";
import { midiToFreq } from "../lib/notes";
import { dbToGain, SHAPE_MIDDLE } from "../lib/phrasing";
import { REVERB_DRY, REVERB_WET } from "../lib/roomImpulse";
import { chooseSource, emitDiagnostic, type FlutePlayer, roomImpulse, sampleGain, type SampledFlute, softClipCurve } from "../lib/sampler";
import { dynamicGain, type ScheduledNote } from "../lib/synth";
import { type Bank, brightnessTilt, chooseTake, describeTake, equivalentTakes, type FluteTake, loopEnd, MAX_SHIFT, type NoteRequest, phraseTilt, playbackRate, SHORT_FADE, SLUR_SKIP, stretch, TILT_CORNER, tiltLoudness } from "./fluteLibrary";
import { DIP_TIME, entryPoint, fades, heardEnd, heardStart, LEVEL_WIDTH, localLevel, loudest, phaseShift, slurDip, type Spot } from "./splice";
import { LEVEL_STEP, type LoadedTake, TakeStore } from "./takeStore";
import { VoiceManager } from "./VoiceManager";

/** Nuance par défaut (mf), 0–1. */
const DEFAULT_VELOCITY = 0.68;
/** Salle calculée : discrète, les prises contiennent déjà un peu de leur propre salle. */
const COMPUTED_WET = 0.16;
/** Un accent se joue au moins à cette force. */
const ACCENT = 0.8;
/** Passage d'une note liée à l'autre (s) : le temps d'un mouvement de doigts. */
export const SLUR_TIME = 0.03;
/** Au-delà de cet intervalle, la hauteur saute (un glissé s'entendrait) : simple passage, sans glisser. */
const GLIDE_MAX = 2;
/** Avance maximale d'une prise dont l'attaque est lente (s). */
const MAX_LEAD = 0.11;
/** Raccord dans une même prise (s) : vers la fin de note, et pour prolonger un son. */
const TAIL_FADE = 0.05;
const LOOP_FADE = 0.15;
/** Une note liée garde du son en réserve après sa fin, jusqu'à ce que la suivante la relaie
 * (assez pour que l'extinction, longue de 0,25 s au plus, n'ait pas commencé). */
const LEGATO_RESERVE = 0.36;

/** Note d'une partition, pour préparer ses prises avant de jouer. */
export interface PieceNote {
  midi: number;
  seconds: number;
  velocity?: number;
  gate?: number;
  slurred?: boolean;
  accent?: boolean;
}

/** Morceau de prise joué à partir de `at` : position `pos` dans le fichier à cet instant. */
interface Segment {
  at: number;
  pos: number;
  /** Volume du morceau, pour que le raccord ne s'entende pas. */
  volume: number;
}

/** Note qui sonne, que la suivante peut relayer. */
interface OpenNote {
  loaded: LoadedTake;
  midi: number;
  velocity: number;
  rate: number;
  end: number;
  /** Gain de la note, hors volume propre de la prise. */
  gain: number;
  sounding: number;
  /** Gain du phrasé à la fin de la note. */
  phraseEnd: number;
  segments: Segment[];
  sources: AudioBufferSourceNode[];
  /** Gain de sortie : c'est lui que la note suivante éteint. */
  out: GainNode;
}

type Part = "melody" | "second";

const scaled = (curve: Float32Array, k: number) => curve.map((v) => v * k);
const semitones = (d: number) => Math.pow(2, d / 12);

function spotOf(l: LoadedTake, at: number): Spot {
  const b = l.buffer;
  return {
    channels: Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c)),
    rate: b.sampleRate,
    at,
    hz: midiToFreq(l.take.midi + l.take.cents / 100),
  };
}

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
  const seen = new Map<string, FluteTake[]>();
  for (const speed of speeds) {
    let previous: FluteTake | undefined;
    notes.forEach((n, i) => {
      const slurredIn = Boolean(notes[i - 1]?.slurred) && notes[i - 1].midi !== n.midi;
      const sounding = soundingFor(n.seconds / speed, n.gate, Boolean(n.slurred));
      const req = { ...requestFor(n.midi, sounding, slurredIn, n.accent ? Math.max(n.velocity ?? 0, ACCENT) : n.velocity, n.gate), previous };
      const key = `${n.midi} ${sounding.toFixed(2)} ${req.velocity.toFixed(0)} ${req.staccato} ${slurredIn} ${previous?.id}`;
      const known = seen.get(key);
      const list = known ?? equivalentTakes(takes, req);
      if (!known) seen.set(key, list);
      for (const t of list) out.set(t.id, t);
      previous = list[0];
    });
  }
  return [...out.values()];
}

export class MultisampledFlute implements FlutePlayer {
  readonly ctx: BaseAudioContext;
  readonly roomLoaded: boolean;
  private readonly output: AudioNode;
  private bus: GainNode;
  private readonly voices = new VoiceManager();
  private readonly turns = new Map<string, number>();
  /** Dernière note de chaque voix. */
  private readonly open = new Map<Part, OpenNote>();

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

  /** Banque jouée : une seule, du début à la fin. */
  get bank(): Bank {
    return this.store.takes[0]?.bank ?? "vsco";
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
    const asked = played.length === notes.length ? notes : [...played, ...notes];
    // prises importées : on n'apprend qu'en les lisant lesquelles sont vibrées, et le choix peut changer
    for (let pass = 0; pass < 4; pass++) {
      const needed = takesForPiece(this.store.takes, asked, speeds);
      if (pass && needed.every((t) => this.store.get(t.id))) break;
      await this.store.loadAll(needed, onProgress);
    }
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
      this.note({ ...n, slurred }, t0, slurredIn, prev, "melody");
    });
    return t0;
  }

  play(midi: number, durationSec: number): void {
    this.note({ midi, start: 0, duration: durationSec, slurred: false }, this.ctx.currentTime + 0.05, false, undefined, "melody");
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
      this.note(convert(n), t0, Boolean(prev?.slurred), prev && convert(prev), "second");
    });
  }

  stop(): void {
    const old = this.bus;
    const now = this.ctx.currentTime;
    old.gain.cancelScheduledValues(now);
    old.gain.setValueAtTime(old.gain.value, now);
    old.gain.linearRampToValueAtTime(0, now + 0.06);
    this.voices.releaseAll(now, 0.06);
    this.open.clear();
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
    const fallback = chooseTake(loaded, req, turn) ?? chooseTake(loaded, { ...req, sounding: 0.1, slurredIn: false, previous: undefined }, turn);
    return fallback && this.store.get(fallback.id);
  }

  private note(n: ScheduledNote, t0: number, slurred: boolean, prev: ScheduledNote | undefined, part: Part): void {
    const c = this.ctx;
    const t = t0 + n.start;
    const before = this.open.get(part);
    // la note d'avant, si elle touche celle-ci
    const last = before && Math.abs(before.end - t) < 0.4 ? before : undefined;
    this.open.delete(part);
    if (this.mine && this.playedByMine(n.midi)) {
      if (last && slurred) this.closeNote(last, t, SLUR_TIME);
      this.mine.schedule([n], 0, t0, prev && { ...prev, slurred });
      return;
    }
    // même hauteur sous une liaison (louré) : la note est redite, il lui faut une attaque
    const slurredIn = slurred && prev?.midi !== n.midi;
    const legato = Boolean(n.slurred);
    const sounding = soundingFor(n.duration, n.gate, legato);
    const velocity = n.velocity ?? DEFAULT_VELOCITY;
    const force = n.accent ? Math.max(velocity, ACCENT) : velocity;
    const loaded = this.pick({ ...requestFor(n.midi, sounding, slurredIn, force, n.gate), previous: last?.loaded.take });
    if (last && slurred && !(slurredIn && loaded)) this.closeNote(last, t, SLUR_TIME);
    if (!loaded) return;
    const { take, gain } = loaded;
    const rate = playbackRate(take, n.midi);
    const { dynamic: simulated, pitch } = brightnessTilt(take, n.midi, force * 127);
    const phrase = n.shape;
    const tilt = simulated + pitch + (phrase ? phraseTilt(n.midi, (phrase[0] + phrase[1] + phrase[2]) / 3) : 0);
    const level = gain * sampleGain(n.midi) * dynamicGain(velocity) * Math.pow(10, -tiltLoudness(loaded.harmonics, tilt) / 20);
    const end = t + sounding;
    const hold = legato ? LEGATO_RESERVE : 0;

    // Sortie de la note : sources → fondus des raccords → (éclaircissement) → nuance → relais.
    const env = c.createGain();
    const out = c.createGain();
    // muet jusqu'à la première consigne : sinon un échantillon passe à plein volume (clic)
    env.gain.value = 0;
    const line = c.createGain();
    if (phrase) {
      const from = Math.max(c.currentTime, t);
      line.gain.value = dbToGain(phrase[0]);
      line.gain.setValueAtTime(dbToGain(phrase[0]), from);
      line.gain.linearRampToValueAtTime(dbToGain(phrase[1]), from + SHAPE_MIDDLE * sounding);
      line.gain.linearRampToValueAtTime(dbToGain(phrase[2]), from + sounding);
    }
    env.connect(line).connect(out).connect(this.bus);
    let entry: AudioNode = env;
    if (Math.abs(tilt) > 0.3) {
      const shelf = c.createBiquadFilter();
      shelf.type = "highshelf";
      shelf.frequency.value = Math.min(12000, TILT_CORNER * midiToFreq(n.midi));
      shelf.gain.value = tilt;
      shelf.connect(env);
      entry = shelf;
    }

    // Entrée
    let start: number;
    let pos: number;
    let glide = 0;
    // volume de la partie jouée, qui n'est pas exactement celui de toute la prise
    const playedLevel = (from: number) => {
      const seconds = Math.max(0.05, Math.min(1.5, sounding - 0.05) * rate);
      return Math.max(0.6, Math.min(1.6, localLevel(loaded.levels, LEVEL_STEP, from + seconds / 2, seconds)));
    };
    let reached: number;
    if (slurredIn) {
      start = Math.max(c.currentTime, t - SLUR_TIME / 2);
      const interval = last ? n.midi - last.midi : 0;
      if (last && Math.abs(interval) <= GLIDE_MAX) glide = interval;
      ({ pos, reached } = this.enterSlur(loaded, rate, start, sounding + hold, glide, last, (at) => level / playedLevel(at), env, last ? slurDip(interval, Math.min(sounding, last.sounding)) : 1, phrase ? dbToGain(phrase[0]) : 1));
    } else {
      // le son atteint la moitié de son volume à l'instant écrit
      const heard = playedLevel(take.attack + 0.01);
      const attack = take.kind === "detachee" ? take.attack : heardStart(loaded.levels, LEVEL_STEP, take.attack, loudest(loaded.levels, LEVEL_STEP, take.attack, take.attack + Math.min(0.25, sounding) * rate));
      pos = Math.max(0, attack - MAX_LEAD * rate);
      start = t - (attack - pos) / rate;
      if (start < c.currentTime) {
        pos += (c.currentTime - start) * rate;
        start = c.currentTime;
      }
      reached = level / heard;
      env.gain.setValueAtTime(0, start);
      // prise entamée après son début : entrée plus douce, le son y est déjà présent
      env.gain.linearRampToValueAtTime(reached, start + (pos > 0.005 ? 0.03 : 0.005));
    }

    const played = this.playTake(loaded, entry, start, pos, rate, end + hold, sounding, (SLUR_TIME / 2) * rate * (1 - semitones(-glide)), () => this.voices.ended(voice));
    if (glide) {
      // pendant le passage, la lecture n'est pas encore à sa vitesse : la position s'en trouve décalée
      const from = rate * semitones(-glide);
      for (const s of played.sources.slice(0, 1)) {
        s.playbackRate.setValueAtTime(from, start);
        s.playbackRate.linearRampToValueAtTime(rate, start + SLUR_TIME);
      }
    }
    const voice = {
      start,
      // la résonance de la prise continue un peu après la fin écrite
      end: end + hold + 0.4,
      release: (at: number, fade: number) => {
        // le nœud a déjà ses automations : on éteint en aval
        const off = c.createGain();
        out.disconnect();
        out.connect(off).connect(this.bus);
        off.gain.setValueAtTime(1, at);
        off.gain.linearRampToValueAtTime(0, at + fade);
      },
    };
    this.voices.add(voice, c.currentTime);
    this.open.set(part, { loaded, midi: n.midi, velocity, rate, end, gain: reached, sounding, phraseEnd: phrase ? dbToGain(phrase[2]) : 1, segments: played.segments, sources: played.sources, out });

    emitDiagnostic(() => ({
      at: t,
      now: c.currentTime,
      midi: n.midi,
      mine: false,
      sample: take.midi,
      ratio: rate,
      velocity: Math.min(127, velocity * 127),
      duration: sounding,
      loop: played.looped,
      synthVibrato: false,
      missing: this.usesMyFlute,
      source: describeTake(take) + (simulated ? ` (nuance simulée, brillance ${simulated > 0 ? "+" : ""}${simulated.toFixed(1)} dB)` : ""),
      phrase,
      vibrato: take.kind === "vibrato" ? "vibrato du flûtiste" : "sans vibrato",
    }));
  }

  /**
   * Relaie la note précédente : renvoie la position d'entrée dans la nouvelle prise, programme son
   * entrée et la sortie de l'autre.
   */
  private enterSlur(l: LoadedTake, rate: number, start: number, seconds: number, glide: number, last: OpenNote | undefined, gainFrom: (pos: number) => number, env: GainNode, dip: number, phraseStart: number): { pos: number; reached: number } {
    const { take } = l;
    const held = { from: take.ready + SLUR_SKIP, to: take.end - 0.05, vib: take.vib };
    const center = start + SLUR_TIME / 2;
    const where = last && this.whereIs(last, center);
    const lastPos = where?.pos;
    // prochain sommet du vibrato de la note d'avant : la nouvelle prise l'atteint au même moment
    const peak = lastPos !== undefined ? last!.loaded.take.vib?.find((p) => p > lastPos + 0.02) : undefined;
    let pos = entryPoint(held, seconds * rate, start, peak === undefined ? undefined : ((peak - lastPos!) / last!.rate) * rate);
    let match = 0;
    if (last && lastPos !== undefined && glide !== 0) {
      // chemin parcouru du début au milieu du passage, la vitesse montant de r0 à rate
      const r0 = rate * semitones(-glide);
      const walked = (SLUR_TIME / 2) * (r0 + (rate - r0) / 4);
      const lastRate = last.rate;
      const extra = (SLUR_TIME / 2) * ((lastRate * semitones(glide) - lastRate) / 4);
      const fit = phaseShift(spotOf(last.loaded, lastPos + extra), spotOf(l, pos + walked));
      pos += fit.shift;
      match = fit.match;
      for (const s of last.sources) {
        s.playbackRate.setValueAtTime(lastRate, start);
        s.playbackRate.linearRampToValueAtTime(lastRate * semitones(glide), start + SLUR_TIME);
      }
    }
    const shape = fades(match);
    if (last) {
      last.out.gain.setValueAtTime(1, Math.max(0, start - DIP_TIME));
      last.out.gain.linearRampToValueAtTime(dip, start);
      last.out.gain.setValueCurveAtTime(scaled(shape.out, dip), start, SLUR_TIME);
      this.stopSources(last, start + SLUR_TIME + 0.01);
    }
    // on reprend au volume où la note d'avant s'arrête, puis on rejoint celui de la nuance écrite
    const reached = gainFrom(pos);
    let from = reached;
    if (last && where && lastPos !== undefined) {
      const heard = ((last.gain * last.phraseEnd) / phraseStart) * where.volume * localLevel(last.loaded.levels, LEVEL_STEP, lastPos - 0.06, 0.2);
      from = Math.max(reached / 2, Math.min(reached * 2, heard / Math.max(0.3, localLevel(l.levels, LEVEL_STEP, pos + 0.06, 0.2))));
    }
    env.gain.setValueCurveAtTime(scaled(shape.in, from * dip), start, SLUR_TIME);
    const back = Math.min(DIP_TIME, 0.15 * seconds);
    if (dip < 1) env.gain.linearRampToValueAtTime(from, start + SLUR_TIME + back);
    env.gain.linearRampToValueAtTime(reached, start + SLUR_TIME + back + Math.min(0.15, 0.35 * seconds));
    return { pos, reached };
  }

  /** Position dans la prise et volume du raccord à un instant donné. */
  private whereIs(o: OpenNote, at: number): { pos: number; volume: number } {
    let s = o.segments[0];
    for (const q of o.segments) if (q.at <= at) s = q;
    return { pos: s.pos + (at - s.at) * o.rate, volume: s.volume };
  }

  private stopSources(o: OpenNote, at: number): void {
    for (const s of o.sources) {
      try {
        s.stop(at);
      } catch {
        // déjà terminée
      }
    }
  }

  private closeNote(o: OpenNote, at: number, fade: number): void {
    o.out.gain.setValueAtTime(1, at - fade / 2);
    o.out.gain.linearRampToValueAtTime(0, at + fade / 2);
    this.stopSources(o, at + fade);
  }

  /**
   * Joue la prise pour que la note s'éteigne à `end` : son tenu (prolongé s'il le faut par des
   * raccords en phase), puis la vraie fin de la note dans la même prise.
   */
  private playTake(l: LoadedTake, out: AudioNode, start: number, pos: number, rate: number, end: number, sounding: number, late: number, onEnd: () => void): { segments: Segment[]; sources: AudioBufferSourceNode[]; looped: boolean } {
    const c = this.ctx;
    const { take, buffer } = l;
    // `late` : retard pris pendant un passage lié, où la lecture n'est pas encore à sa vitesse
    const segments: Segment[] = [{ at: start, pos: pos - late, volume: 1 }];
    const detached = take.kind === "detachee";
    /** `even` : reprise dans le son plein, où le volume est le même ; le corriger à chaque reprise ferait enfler la note. */
    const cuts: { at: number; from: number; to: number; fade: number; even?: boolean }[] = [];
    // Fin : le passage enregistré se termine à `tailEnd`, on y entre assez tôt pour l'entendre naturel.
    const wantedLead = detached ? 0.03 : Math.max(0.05, 0.35 * sounding) * rate;
    // note brève : elle s'éteint par rapport à son plus fort moment, pas à celui de toute la prise
    const body = pos + Math.max(0, sounding - wantedLead / rate) * rate;
    const crest = sounding < 0.6 ? loudest(l.levels, LEVEL_STEP, pos, body) / Math.max(0.05, localLevel(l.levels, LEVEL_STEP, body, LEVEL_WIDTH)) : 1;
    const tailEnd = detached ? take.tailEnd : heardEnd(l.levels, LEVEL_STEP, take.tail, take.tailEnd, wantedLead, Math.min(1.6, crest));
    const tailLead = Math.min(tailEnd - take.tail, wantedLead);
    const tailFrom = tailEnd - tailLead;
    const tailAt = end - tailLead / rate;
    const here = (at: number) => {
      const s = segments[segments.length - 1];
      return s.pos + (at - s.at) * rate;
    };
    // Prolongation d'une note plus longue que la prise
    const loopFrom = take.ready + 0.15;
    const loopFade = Math.min(LOOP_FADE, (take.end - loopFrom) / 4);
    if (detached) {
      // note un peu plus longue que la prise : son milieu est repris une fois ou deux, attaque et fin restent
      const fade = SHORT_FADE;
      const back = stretch(take);
      while (back && here(tailAt) > tailFrom + 0.012 && cuts.length < 6) {
        const s = segments[segments.length - 1];
        const at = s.at + (loopEnd(take) - fade - s.pos) / rate;
        const jump = Math.min(back, Math.max(0.02, here(tailAt) - tailFrom));
        cuts.push({ at, from: here(at), to: here(at) - jump, fade, even: true });
        segments.push({ at, pos: loopEnd(take) - fade - jump, volume: 1 });
        if (at + fade > tailAt - 0.01 || jump / rate < 0.02) break;
      }
    }
    while (!detached && here(tailAt) > take.end + 0.02 && take.end - loopFrom > 0.2) {
      const s = segments[segments.length - 1];
      const at = s.at + (take.end - loopFade - s.pos) / rate;
      const peak = take.vib?.find((p) => p > take.end - loopFade / 2);
      const wanted = entryPoint({ from: loopFrom, to: take.end - loopFade, vib: take.vib }, Math.max(0.2, (take.end - loopFrom) * 0.6), at, peak === undefined ? undefined : peak - (take.end - loopFade));
      if (at <= s.at + loopFade) break;
      cuts.push({ at, from: here(at), to: wanted, fade: loopFade });
      segments.push({ at, pos: wanted, volume: 1 });
    }
    const looped = !detached && cuts.length > 0;
    const tailFade = detached ? 0.012 : Math.min(TAIL_FADE, sounding / 4);
    // arrivée d'elle-même sur sa fin (prise détachée jouée en entier), rien à raccorder
    if (Math.abs(here(tailAt) - tailFrom) > 0.008 && here(tailAt) < tailFrom + 0.02 + (detached ? 0 : Infinity) && tailAt > start + 0.01) {
      cuts.push({ at: tailAt - tailFade / 2, from: here(tailAt - tailFade / 2), to: tailFrom - (tailFade / 2) * rate, fade: tailFade });
      segments.push({ at: tailAt - tailFade / 2, pos: tailFrom - (tailFade / 2) * rate, volume: 1 });
    }

    const sources: AudioBufferSourceNode[] = [];
    let volume = 1;
    let fadeIn: { curve: Float32Array; time: number } | undefined;
    for (let i = 0; i < segments.length; i++) {
      const cut = cuts[i];
      const seg = segments[i];
      const src = c.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      let node: AudioNode = src;
      if (cut || fadeIn) {
        const g = c.createGain();
        g.gain.value = fadeIn ? 0 : volume;
        if (fadeIn) g.gain.setValueCurveAtTime(scaled(fadeIn.curve, volume), seg.at, fadeIn.time);
        if (cut) {
          const middle = cut.fade / 2;
          // position réelle : le raccord d'avant a déjà décalé la lecture d'une fraction de période
          const from = seg.pos + (cut.at - seg.at) * rate;
          const fit = phaseShift(spotOf(l, from + middle * rate), spotOf(l, cut.to + middle * rate));
          const shape = fades(fit.match);
          segments[i + 1].pos = Math.max(0, cut.to + fit.shift);
          const outAt = Math.max(cut.at, seg.at + (fadeIn?.time ?? 0) + 0.001);
          g.gain.setValueCurveAtTime(scaled(shape.out, volume), outAt, cut.fade);
          fadeIn = { curve: shape.in, time: cut.fade };
          src.start(seg.at, i ? seg.pos : pos);
          src.stop(outAt + cut.fade + 0.005);
          // même volume de part et d'autre du raccord
          const width = detached ? 0.03 : LEVEL_WIDTH;
          const a = localLevel(l.levels, LEVEL_STEP, from, width);
          const b = localLevel(l.levels, LEVEL_STEP, segments[i + 1].pos, width);
          if (!cut.even) volume *= Math.max(0.6, Math.min(1.7, a / Math.max(0.05, b)));
          segments[i + 1].volume = volume;
        }
        node = src.connect(g);
      }
      if (!cut) {
        src.start(seg.at, i ? seg.pos : pos);
        src.onended = onEnd;
      }
      node.connect(out);
      sources.push(src);
    }
    return { segments, sources, looped };
  }
}
