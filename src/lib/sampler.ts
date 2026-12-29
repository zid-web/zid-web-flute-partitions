import type { PianoNote } from "./accompaniment";
import { midiToFreq, midiToName } from "./notes";
import { type Dynamic, MY_FLUTE_REACH, NOISE_WARNING_DB, type StoredTake, takeDynamic, takeSlot } from "./myFlute";
import { REVERB_DRY, REVERB_WET } from "./roomImpulse";
import { type Contour, levelAt, type VibratoMode, noteExpression, releaseFor, segmentCurves, vibratoContour } from "./fluteExpression";
import { dbToGain, type Shape, shapeAt } from "./phrasing";
import { dynamicGain, type ScheduledNote } from "./synth";

/**
 * Vraie flûte traversière pour le mode « Écouter » : enregistrements note par note
 * (VSCO-2 Community Edition, CC0 — voir public/samples/flute/CREDITS.txt), embarqués dans
 * l'application (hors ligne). Un enregistrement tous les 3 à 4 demi-tons, du Do4 au Do7 :
 * chaque note est jouée depuis le plus proche, transposé de 2 demi-tons au plus.
 * Une note plus longue que l'enregistrement est prolongée par des fondus enchaînés.
 * Jeu naturel (`fluteExpression.ts`) : vibrato retardé, souffle, micro-désaccords, portamento des
 * notes liées, variations de chaque note ; son rond et charnu (filtre de brillance par note selon la
 * nuance, bas-médium renforcé, aigus adoucis).
 */

/** Interface commune au synthétiseur et à la flûte échantillonnée. */
export interface FlutePlayer {
  readonly ctx: BaseAudioContext;
  resume(): Promise<void>;
  /**
   * Programme une mélodie ; renvoie l'heure audio du départ (`at` si donnée : suite d'une mélodie
   * déjà commencée, programmée par morceaux).
   */
  schedule(notes: ScheduledNote[], lead?: number, at?: number, previous?: ScheduledNote): number;
  play(midi: number, durationSec: number): void;
  /**
   * Programme une autre voix (2ᵉ flûte d'un duo) : `t0` = heure audio du temps `origin` de la
   * partition, `speed` = tempo choisi / tempo écrit ; les notes hors de [origin, until[ sont ignorées.
   */
  scheduleAt(notes: PianoNote[], t0: number, opts?: { origin?: number; until?: number; speed?: number; late?: number }): void;
  stop(): void;
  close(): void;
}

/** Enregistrement à utiliser pour une note, et vitesse de lecture (transposition). */
export function pickSample(midi: number, available: number[]): { sample: number; rate: number } {
  const sample = available.reduce((best, s) => {
    const d = Math.abs(s - midi) - Math.abs(best - midi);
    // à égalité, l'enregistrement du dessus (descendre un peu le son reste plus naturel)
    return d < 0 || (d === 0 && s > best) ? s : best;
  });
  return { sample, rate: Math.pow(2, (midi - sample) / 12) };
}

/**
 * Fin de la partie tenue d'un enregistrement (secondes) : après, le son s'éteint (fin du souffle,
 * fondu). On ne s'en sert pas pour prolonger une note. Repère : dernier instant où le volume
 * (par fenêtres de 50 ms) vaut encore 70 % du volume médian.
 */
export function sustainEnd(data: Float32Array, sampleRate: number): number {
  const win = Math.max(1, Math.floor(sampleRate * 0.05));
  const rms: number[] = [];
  for (let i = 0; i + win <= data.length; i += win) {
    let sum = 0;
    for (let k = i; k < i + win; k++) sum += data[k] * data[k];
    rms.push(Math.sqrt(sum / win));
  }
  if (rms.length === 0) return 0;
  const median = [...rms].sort((a, b) => a - b)[rms.length >> 1];
  let last = rms.length - 1;
  while (last > 0 && rms[last] < median * 0.7) last--;
  return (last * win) / sampleRate;
}

/**
 * AMÉLIORATION #3 — « Ma flûte » d'abord, à ±2 demi-tons au plus (au-delà, la transposition
 * s'entend) ; sinon la flûte de référence, et `missing` signale la note à enregistrer.
 */
export function chooseSource(
  midi: number,
  mine: number[],
  reference: number[],
): { mine: boolean; sample: number; missing: boolean } {
  if (mine.length) {
    const { sample } = pickSample(midi, mine);
    if (Math.abs(sample - midi) <= MY_FLUTE_REACH) return { mine: true, sample, missing: false };
  }
  return { mine: false, sample: pickSample(midi, reference).sample, missing: mine.length > 0 };
}

/**
 * AMÉLIORATION #3 — note transposée vers le haut : le timbre s'éclaircit (formants déplacés), on
 * coupe au-dessus de 4000 / ratio Hz ; jamais sous 3 fois la fondamentale (la note reste entière).
 * Pas de filtre (null) si la note n'est pas transposée vers le haut.
 */
export function transposeCutoff(midi: number, ratio: number): number | null {
  if (ratio <= 1.0001) return null;
  return Math.max(4000 / ratio, 3 * midiToFreq(midi));
}

// AMÉLIORATION #4 — plusieurs nuances et prises par note.

/** Une prise de « Ma flûte » prête à jouer. */
export interface Layer {
  dynamic: Dynamic;
  slot: number;
  buffer: AudioBuffer;
  cents: number;
  /** Son saturé au micro à l'enregistrement (signalé dans le diagnostic). */
  clipped?: boolean;
  /** Pic de l'enregistrement, gain d'égalisation et bruit de fond relatif (diagnostic). */
  peak: number;
  gainDb?: number;
  noiseDb?: number;
}

/** Pic (valeur absolue maximale) d'un enregistrement. */
export function peakOf(pcm: ArrayLike<number>): number {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = Math.abs(pcm[i]);
    if (v > peak) peak = v;
  }
  return peak;
}

/**
 * Seuils (vélocité MIDI) entre les prises p / mf / f, placés au milieu entre les nuances écrites :
 * pp, p → p ; mp, mf → mf ; f, ff, fff → f. Vélocités produites pour une partition d'Audiveris
 * (nuance écrite, sinon `<sound dynamics>` : ppp 34, pp 45, p 56, mp 67, mf 89, f 100, ff 122, fff 144)
 * : p = 59,7 (ou 56,9), mp = 73,7 (ou 68,1), mf = 86,4 (ou 90,4), f = 101,6 — aucune près d'un seuil.
 */
// TODO (4 couches) : ces seuils ne valent que pour 3 prises p / mf / f, où mp rejoint mf. Avec une
// 4ᵉ couche (pp / p / mf / f), il faudra les revoir : 66 / 94 ne conviendront plus (seuil pp / p à
// placer entre pp 44,5 et p 59,7, mp à rattacher à p ou à mf).
export const DYNAMIC_THRESHOLDS = { p: 66, mf: 94 };

/** Nuance de la prise à jouer d'après la force de la note (0–1, mf ≈ 0,68). Un accent joue la prise forte. */
export function dynamicFor(velocity = 0.68, accent = false): Dynamic {
  if (accent) return "f";
  const midiVelocity = velocity * 127;
  return midiVelocity < DYNAMIC_THRESHOLDS.p ? "p" : midiVelocity < DYNAMIC_THRESHOLDS.mf ? "mf" : "f";
}

/** Nuances de repli, de la plus proche à la plus lointaine. */
const FALLBACK: Record<Dynamic, Dynamic[]> = { p: ["p", "mf", "f"], mf: ["mf", "f", "p"], f: ["f", "mf", "p"] };

/**
 * Prise à jouer parmi celles d'une note : la nuance voulue, sinon la plus proche (le volume suit
 * toujours la nuance écrite : les prises sont égalisées à l'enregistrement) ; parmi ses prises,
 * à tour de rôle (`turn` = nombre de fois déjà jouée) pour éviter l'effet « mitraillette ».
 */
export function pickLayer<T extends { dynamic: Dynamic; slot: number }>(layers: T[], wanted: Dynamic, turn: number): T | undefined {
  for (const d of FALLBACK[wanted]) {
    const takes = layers.filter((l) => l.dynamic === d).sort((a, b) => a.slot - b.slot);
    if (takes.length) return takes[turn % takes.length];
  }
  return undefined;
}

/**
 * AMÉLIORATION #4 — compteur d'alternance des prises : un par note JOUÉE (et nuance), pas par
 * enregistrement source. Avec un compteur par source, une mélodie qui alterne deux notes servies par
 * le même enregistrement (Do4, Ré4 transposé, Do4, Ré4…) donnerait toujours la prise 1 à l'une et la
 * prise 2 à l'autre ; ici chaque note alterne ses propres prises.
 */
export function roundRobinKey(midi: number, dynamic: Dynamic): string {
  return `${midi}-${dynamic}`;
}

// AMÉLIORATION #8 — mode diagnostic.

/** Ce qui a été joué pour une note : de quel enregistrement, comment. */
export interface NoteDiagnostic {
  /** Heure audio du début de la note, et heure audio au moment où elle est programmée. */
  at: number;
  now: number;
  midi: number;
  /** « Ma flûte » ou flûte de référence. */
  mine: boolean;
  /** Hauteur de l'enregistrement utilisé, sa nuance et son numéro de prise (Ma flûte). */
  sample: number;
  dynamic?: Dynamic;
  slot?: number;
  /** Vitesse de lecture (transposition). */
  ratio: number;
  /** Force 0–127. */
  velocity: number;
  /** Durée jouée (s). */
  duration: number;
  loop: boolean;
  /** Vibrato de synthèse (prise sans vibrato) ou vibrato enregistré. */
  synthVibrato: boolean;
  /** Pas de note de « Ma flûte » à ±2 demi-tons : flûte de référence. */
  missing: boolean;
  /** Prise de « Ma flûte » saturée au micro à l'enregistrement. */
  clipped?: boolean;
  /** Pic de l'enregistrement joué (Ma flûte ou référence), gain d'égalisation et bruit de fond (Ma flûte). */
  peak?: number;
  gainDb?: number;
  noiseDb?: number;
  /** Banque multi-échantillonnée : prise jouée et son vibrato, en clair. */
  source?: string;
  vibrato?: string;
  /** Phrasé (dB au début, au milieu, à la fin). */
  phrase?: Shape;
}

/**
 * Écouteur du mode diagnostic, commun à toutes les flûtes : branché avant « Écouter », il reçoit
 * aussi les premières notes (programmées dès le chargement des sons).
 */
let diagnosticListener: ((d: NoteDiagnostic) => void) | undefined;
export function setDiagnosticListener(listener: ((d: NoteDiagnostic) => void) | undefined): void {
  diagnosticListener = listener;
}

/** Annonce une note programmée à l'écran de diagnostic (moteur multi-échantillonné, `src/audio/`). */
export function emitDiagnostic(d: () => NoteDiagnostic): void {
  diagnosticListener?.(d());
}

/** Ligne lisible du diagnostic (écran et console). */
export function describeNote(d: NoteDiagnostic): string {
  const semitones = 12 * Math.log2(d.ratio);
  const shift = Math.abs(semitones) < 0.05 ? "sans transposition" : `×${d.ratio.toFixed(3)} (${semitones > 0 ? "+" : ""}${semitones.toFixed(1)} ½ ton)`;
  const source = d.source
    ? d.source
    : d.mine
    ? `Ma flûte ${midiToName(d.sample)} ${d.dynamic ?? "mf"} prise ${d.slot ?? 1}`
    : `référence ${midiToName(d.sample)}`;
  return [
    `${midiToName(d.midi)} ← ${source}`,
    shift,
    `vélocité ${Math.round(d.velocity)}`,
    ...(d.phrase ? [`phrasé ${d.phrase.map((v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(1).replace(".", ",")}`).join(" → ")} dB`] : []),
    `${d.duration.toFixed(2)} s`,
    `boucle ${d.loop ? "oui" : "non"}`,
    d.vibrato ? d.vibrato : d.synthVibrato ? "vibrato de synthèse (superposé)" : d.mine ? "vibrato naturel (tel quel)" : "vibrato enregistré (retardé)",
    ...(d.peak !== undefined ? [`pic ${d.peak.toFixed(2).replace(".", ",")}`] : []),
    ...(d.gainDb !== undefined ? [`égalisée ${d.gainDb >= 0 ? "+" : ""}${d.gainDb.toFixed(1).replace(".", ",")} dB`] : []),
    ...(d.noiseDb !== undefined
      ? [`bruit ${d.noiseDb.toFixed(0)} dB${d.noiseDb > NOISE_WARNING_DB ? " ⚠️" : ""}`]
      : []),
    ...(d.clipped ? ["saturé au micro ⚠️"] : []),
    ...(d.missing ? ["⚠️ pas de note de Ma flûte à ±2 demi-tons"] : []),
  ].join(" · ");
}

/**
 * Courbe d'écrêtage doux : identique jusqu'à `knee`, puis arrondie (tanh) vers 1 sans jamais le
 * dépasser. Sert de limiteur en sortie.
 */
export function softClipCurve(knee = 0.8, points = 2049): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const x = (i / (points - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

/** Volume selon le registre : la flûte est douce dans le grave et plus brillante dans l'aigu. */
export function sampleGain(midi: number): number {
  return 0.85 + 0.35 * Math.min(1, Math.max(0, (midi - 60) / 30));
}

const LOOP_FROM = 1.2; // reprise après l'attaque, pour prolonger une note longue
const CROSSFADE = 0.25;

// AMÉLIORATION #5 — boucle du son tenu.
export const LOOP = {
  /** Enregistrements bouclés : plus longs que 2 s. */
  minDuration: 2,
  start: 1.2,
  end: 1.9,
  /** La fin est ajustée à ±50 ms pour que le raccord tombe au même endroit de l'onde. */
  search: 0.05,
  /** Fondu enchaîné au raccord (secondes de son joué). */
  crossfade: 0.05,
} as const;

/**
 * AMÉLIORATION #5 — points de boucle d'un enregistrement (secondes) : de 1,2 s à environ 1,9 s,
 * la fin choisie là où l'onde ressemble le plus au début de la boucle (corrélation sur 60 ms) ;
 * le raccord ne s'entend pas. null si l'enregistrement est trop court ou s'éteint avant.
 */
export function loopPoints(data: Float32Array, sampleRate: number, held = data.length / sampleRate): { start: number; end: number } | null {
  if (data.length / sampleRate <= LOOP.minDuration) return null;
  const win = Math.round(0.06 * sampleRate);
  const s0 = Math.round(LOOP.start * sampleRate);
  const lo = Math.round((LOOP.end - LOOP.search) * sampleRate);
  const hi = Math.min(Math.round((LOOP.end + LOOP.search) * sampleRate), Math.round(held * sampleRate) - win, data.length - win);
  if (hi < lo || s0 + win > data.length) return null;
  let e0 = 0;
  for (let i = s0; i < s0 + win; i++) e0 += data[i] * data[i];
  let best = lo;
  let bestScore = -Infinity;
  for (let e = lo; e <= hi; e++) {
    let dot = 0;
    let energy = 0;
    for (let i = 0; i < win; i++) {
      dot += data[s0 + i] * data[e + i];
      energy += data[e + i] * data[e + i];
    }
    const score = dot / Math.sqrt(e0 * energy + 1e-12);
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }
  return { start: LOOP.start, end: best / sampleRate };
}

/** Courbes de fondu enchaîné à puissance constante (pas de creux de volume au raccord). */
const FADE_IN = Float32Array.from({ length: 32 }, (_, i) => Math.sin((Math.PI / 2) * (i / 31)));
const FADE_OUT = Float32Array.from({ length: 32 }, (_, i) => Math.cos((Math.PI / 2) * (i / 31)));

export class SampledFlute implements FlutePlayer {
  readonly ctx: BaseAudioContext;
  private output: AudioNode;
  private bus: GainNode;
  private notes: number[];
  private ends = new Map<AudioBuffer, number>();
  /** AMÉLIORATION #4 — prises de « Ma flûte » par hauteur, et tour de chaque (hauteur, nuance). */
  private mine = new Map<number, Layer[]>();
  private turns = new Map<string, number>();
  /** Pic des enregistrements de la flûte de référence (diagnostic), calculé une fois. */
  private refPeaks = new Map<AudioBuffer, number>();
  private referencePeak(buffer: AudioBuffer): number {
    let p = this.refPeaks.get(buffer);
    if (p === undefined) {
      p = peakOf(buffer.getChannelData(0));
      this.refPeaks.set(buffer, p);
    }
    return p;
  }
  private myBuffers = new Set<AudioBuffer>();
  private myNotes: number[] = [];
  /** Vibrato mesuré de chaque enregistrement (calculé à sa première utilisation). */
  private contours = new Map<AudioBuffer, Contour>();
  /** AMÉLIORATION #2 — prises de « Ma flûte » jouées avec le vibrato de synthèse (réglage par note). */
  private straight = new Set<AudioBuffer>();
  /** AMÉLIORATION #5 — points de boucle de chaque enregistrement (calculés à sa première utilisation). */
  private loops = new Map<AudioBuffer, { start: number; end: number } | null>();
  private pitchOf = new Map<AudioBuffer, number>();
  private noise: AudioBuffer;
  /** AMÉLIORATION #3 — hauteurs jouées par la flûte de référence faute d'enregistrement proche. */
  readonly missing = new Set<number>();
  /** AMÉLIORATION #8 — appelé pour chaque note programmée (mode diagnostic). */
  onNote?: (d: NoteDiagnostic) => void;
  /** AMÉLIORATION #1 — vrai si la salle importée par l'utilisateur est utilisée. */
  roomLoaded = false;

  private constructor(
    ctx: BaseAudioContext,
    private buffers: Map<number, AudioBuffer>,
    takes: StoredTake[],
    room?: AudioBuffer,
    vibratoOff: number[] = [],
  ) {
    this.ctx = ctx;
    this.notes = [...buffers.keys()].sort((a, b) => a - b);
    for (const take of takes) {
      const buffer = ctx.createBuffer(1, take.pcm.length, take.sampleRate);
      buffer.copyToChannel(new Float32Array(take.pcm), 0);
      const layers = this.mine.get(take.midi) ?? [];
      layers.push({ dynamic: takeDynamic(take), slot: takeSlot(take), buffer, cents: take.cents, clipped: take.clipped, peak: peakOf(take.pcm), gainDb: take.gainDb, noiseDb: take.noiseDb });
      this.myBuffers.add(buffer);
      // AMÉLIORATION #2 — vibrato de synthèse sauf si désactivé pour cette note (la flûte de
      // référence garde toujours son vibrato enregistré)
      if (!vibratoOff.includes(take.midi)) this.straight.add(buffer);
      this.mine.set(take.midi, layers);
    }
    this.myNotes = [...this.mine.keys()].sort((a, b) => a - b);
    for (const [midi, buffer] of buffers) this.pitchOf.set(buffer, midi);
    for (const [midi, layers] of this.mine) for (const l of layers) this.pitchOf.set(l.buffer, midi);
    for (const buffer of this.pitchOf.keys()) {
      this.ends.set(buffer, sustainEnd(buffer.getChannelData(0), buffer.sampleRate));
    }
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.ratio.value = 2.5;
    // Avec ±18 dB de nuances, un fff ne doit jamais saturer : écrêtage doux des seules crêtes
    // (au-delà de 0,8), sans gain automatique qui tasserait l'écart p / f.
    const limiter = ctx.createWaveShaper();
    limiter.curve = softClipCurve();
    limiter.oversample = "4x";
    compressor.connect(limiter).connect(ctx.destination);
    // Son rond et charnu : bas-médium renforcé, aigus durs adoucis, haut du spectre coupé.
    const body = ctx.createBiquadFilter();
    body.type = "lowshelf";
    body.frequency.value = 250;
    body.gain.value = 2;
    const warmth = ctx.createBiquadFilter();
    warmth.type = "peaking";
    warmth.frequency.value = 450;
    warmth.Q.value = 0.9;
    warmth.gain.value = 2.5;
    const soft = ctx.createBiquadFilter();
    soft.type = "peaking";
    soft.frequency.value = 3200;
    soft.Q.value = 1;
    soft.gain.value = -2.5;
    const top = ctx.createBiquadFilter();
    top.type = "lowpass";
    top.frequency.value = 9000;
    top.Q.value = 0.5;
    this.noise = whiteNoise(ctx, 2);
    // AMÉLIORATION #1 — réverbération à convolution sur la sortie globale : la salle importée par
    // l'utilisateur (« Ma flûte » → Salle), sinon une salle calculée (secours algorithmique) ;
    // 25 % de son réverbéré, 75 % de son direct.
    const reverb = ctx.createConvolver();
    reverb.normalize = true;
    reverb.buffer = room ?? roomImpulse(ctx, 1.8);
    this.roomLoaded = room !== undefined;
    const dry = ctx.createGain();
    dry.gain.value = REVERB_DRY;
    const wet = ctx.createGain();
    wet.gain.value = REVERB_WET;
    top.connect(dry).connect(compressor);
    top.connect(reverb).connect(wet).connect(compressor);
    body.connect(warmth).connect(soft).connect(top);
    this.output = body;
    this.bus = this.newBus();
  }

  /** Vrai si au moins une note de « Ma flûte » est utilisée. */
  get usesMyFlute(): boolean {
    return this.myNotes.length > 0;
  }

  /** AMÉLIORATION #8 — hauteurs enregistrées dans « Ma flûte » (rapport des notes manquantes). */
  get recordedNotes(): number[] {
    return [...this.myNotes];
  }

  /**
   * Charge les enregistrements de référence (depuis le cache hors ligne après la première visite)
   * et, s'il y en a, les notes de « Ma flûte » enregistrées sur l'appareil.
   */
  static async load(
    ctx: BaseAudioContext = new AudioContext({ latencyHint: "playback" }),
    baseUrl = import.meta.env.BASE_URL,
    takes: StoredTake[] = [],
    room?: ArrayBuffer | null,
    vibratoOff: number[] = [],
  ) {
    const dir = `${baseUrl}samples/flute/`;
    const notes = (await (await fetch(`${dir}notes.json`)).json()) as number[];
    const entries = await Promise.all(
      notes.map(async (midi) => {
        const res = await fetch(`${dir}flute-${midi}.mp3`);
        if (!res.ok) throw new Error(`Échantillon de flûte manquant (${midi})`);
        return [midi, await ctx.decodeAudioData(await res.arrayBuffer())] as const;
      }),
    );
    // AMÉLIORATION #1 — salle importée ; illisible → salle calculée.
    let roomBuffer: AudioBuffer | undefined;
    if (room) {
      try {
        roomBuffer = await ctx.decodeAudioData(room.slice(0));
      } catch {
        console.warn("[flûte] Fichier de salle illisible : salle calculée utilisée.");
      }
    }
    return new SampledFlute(ctx, new Map(entries), takes, roomBuffer, vibratoOff);
  }

  async resume(): Promise<void> {
    if (this.ctx instanceof AudioContext && this.ctx.state === "suspended") await this.ctx.resume();
  }

  schedule(notes: ScheduledNote[], lead = 0.12, at?: number, previous?: ScheduledNote): number {
    const t0 = at ?? this.ctx.currentTime + lead;
    notes.forEach((n, i) => {
      const next = notes[i + 1];
      const adjacent = (a: ScheduledNote, b: ScheduledNote) => Math.abs(b.start - (a.start + a.duration)) < 0.01;
      // Liaisons écrites si la partition en donne, sinon déduites de l'enchaînement des notes.
      const legato = n.slurred ?? (next !== undefined && adjacent(n, next));
      // `previous` : dernière note du morceau précédent (mélodie programmée par morceaux)
      const prev = i === 0 ? previous : notes[i - 1];
      const slurredIn = prev !== undefined && (prev.slurred ?? adjacent(prev, n));
      this.note(n.midi, t0 + n.start, n.duration, legato, slurredIn, n.velocity, n.gate, prev?.midi, n.accent, n.shape);
    });
    return t0;
  }

  play(midi: number, durationSec: number): void {
    this.note(midi, this.ctx.currentTime + 0.02, durationSec, false, false);
  }

  scheduleAt(notes: PianoNote[], t0: number, { origin = 0, until = Infinity, speed = 1, late = 0.01 } = {}): void {
    notes.forEach((n, i) => {
      if (n.startSec < origin - 1e-6 || n.startSec >= until - 1e-6) return;
      const at = t0 + (n.startSec - origin) / speed;
      if (at < this.ctx.currentTime - late) return;
      const slurredIn = Boolean(notes[i - 1]?.slurred);
      this.note(n.midi, Math.max(at, this.ctx.currentTime), n.seconds / speed, Boolean(n.slurred), slurredIn, n.velocity, n.gate, notes[i - 1]?.midi, n.accent);
    });
  }

  stop(): void {
    const old = this.bus;
    const now = this.ctx.currentTime;
    old.gain.cancelScheduledValues(now);
    old.gain.setValueAtTime(old.gain.value, now);
    old.gain.linearRampToValueAtTime(0, now + 0.06);
    setTimeout(() => old.disconnect(), 250);
    this.bus = this.newBus();
  }

  close(): void {
    if (this.ctx instanceof AudioContext) void this.ctx.close();
  }

  private newBus(): GainNode {
    const bus = this.ctx.createGain();
    bus.connect(this.output);
    return bus;
  }

  /** Vibrato mesuré d'un enregistrement (une fois, à sa première utilisation). */
  private contour(buffer: AudioBuffer): Contour | undefined {
    const midi = this.pitchOf.get(buffer);
    if (midi === undefined) return undefined;
    let c = this.contours.get(buffer);
    if (!c) {
      c = vibratoContour(buffer.getChannelData(0), buffer.sampleRate, midi);
      this.contours.set(buffer, c);
    }
    return c;
  }

  /**
   * `legato` : la note suivante enchaîne sans silence (on ne détache presque pas) ;
   * `slurredIn` : la précédente enchaînait, on entre sans la petite attaque soufflée
   * (et on glisse depuis sa hauteur `prevMidi`).
   */
  private note(
    midi: number,
    t: number,
    written: number,
    legato: boolean,
    slurredIn: boolean,
    velocity?: number,
    gate?: number,
    prevMidi?: number,
    accent?: boolean,
    phrase?: Shape,
  ): { loop: boolean } | undefined {
    const source = chooseSource(midi, this.myNotes, this.notes);
    if (source.missing && !this.missing.has(midi)) {
      // AMÉLIORATION #3 — aucune de vos notes à ±2 demi-tons : flûte de référence, signalé une fois
      this.missing.add(midi);
      console.warn(`[flûte] ${midiToName(midi)} : aucune note de « Ma flûte » à ±2 demi-tons, flûte de référence utilisée.`);
    }
    // AMÉLIORATION #4 — prise de la nuance voulue, à tour de rôle
    let mine: Layer | undefined;
    if (source.mine) {
      const wanted = dynamicFor(velocity, accent); // AMÉLIORATION #6 — accent → prise forte
      const key = roundRobinKey(midi, wanted);
      const turn = this.turns.get(key) ?? 0;
      this.turns.set(key, turn + 1);
      mine = pickLayer(this.mine.get(source.sample) ?? [], wanted, turn);
    }
    const buffer = mine?.buffer ?? this.buffers.get(source.sample);
    if (!buffer) return;
    // transposition, et correction de la justesse mesurée à l'enregistrement de « Ma flûte »
    const rate = Math.pow(2, (midi - source.sample - (mine?.cents ?? 0) / 100) / 12);
    // Articulation écrite (staccato…) sinon jeu habituel ; nuance écrite sinon mf.
    const sounding = Math.max(0.06, written * (gate ?? (legato ? 0.98 : 0.9)));
    const end = t + sounding;
    const release = releaseFor(sounding, gate, legato);
    const tail = release + 0.05; // le son est coupé une fois éteint
    const ex = noteExpression({ midi, duration: sounding, velocity, prevMidi: slurredIn ? prevMidi : undefined, slurredIn, clock: t });
    const level = sampleGain(midi) * dynamicGain(velocity);
    const held = this.ends.get(buffer) ?? buffer.duration;
    const contour = this.contour(buffer);
    const synthetic = this.straight.has(buffer); // AMÉLIORATION #2
    const vibratoMode: VibratoMode = synthetic ? "synthetic" : this.myBuffers.has(buffer) ? "natural" : "delayed";
    const c = this.ctx;

    // Enveloppe : attaque, enflement des notes longues, extinction.
    const env = c.createGain();
    const shape = new Float32Array(Math.max(2, Math.ceil(sounding / 0.02) + 1));
    for (let i = 0; i < shape.length; i++) shape[i] = level * levelAt(ex, (i * sounding) / (shape.length - 1), sounding) * (phrase ? dbToGain(shapeAt(phrase, i / (shape.length - 1))) : 1);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(shape[0], t + ex.attack);
    if (sounding > ex.attack + 0.05) env.gain.setValueCurveAtTime(shape.subarray(1), t + ex.attack + 0.01, sounding - ex.attack - 0.015);
    // AMÉLIORATION #6 — extinction d'après la partition (80 ms staccato/courte, 250 ms tenue…)
    env.gain.setTargetAtTime(0, end, release / 4);
    // Harmoniques contrôlées : le filtre s'ouvre à l'attaque, plus ou moins selon la nuance.
    const tone = c.createBiquadFilter();
    tone.type = "lowpass";
    tone.Q.value = 0.4;
    tone.frequency.setValueAtTime(slurredIn ? ex.brightness : ex.brightness * 0.6, t);
    tone.frequency.exponentialRampToValueAtTime(ex.brightness, t + 0.08);
    // AMÉLIORATION #3 — passe-bas si l'enregistrement est transposé vers le haut.
    const cutoff = transposeCutoff(midi, rate);
    if (cutoff !== null) {
      const lift = c.createBiquadFilter();
      lift.type = "lowpass";
      lift.frequency.value = cutoff;
      lift.Q.value = 0.5;
      env.connect(tone).connect(lift).connect(this.bus);
    } else {
      env.connect(tone).connect(this.bus);
    }

    this.breath(t, end, level, slurredIn, midi, release);

    // AMÉLIORATION #5 — enregistrement de plus de 2 s : boucle de 1,2 à ~1,9 s (fondu de 50 ms),
    // aussi longtemps que la note le demande, sans refaire l'attaque. Plus court : morceaux du son
    // tenu en fondu enchaîné, comme avant.
    if (!this.loops.has(buffer)) this.loops.set(buffer, loopPoints(buffer.getChannelData(0), buffer.sampleRate, held));
    const loop = this.loops.get(buffer) ?? null;
    const xf = loop ? LOOP.crossfade : CROSSFADE;
    let start = t;
    // AMÉLIORATION #6 — note liée : on entre après l'attaque enregistrée (pas de réattaque)
    let offset = slurredIn ? 0.08 : 0;
    let first = true;
    let looped = false;
    while (start < end + tail) {
      // fin de ce morceau (heure audio) : le suivant prend le relais pendant les `xf` dernières secondes
      const segEnd = loop
        ? start + Math.max(2 * xf, (loop.end - offset) / rate) + xf
        : start + Math.max(3 * CROSSFADE, (held - offset) / rate);
      const src = c.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      const fade = c.createGain();
      const continues = segEnd < end + tail;
      if (first) fade.gain.setValueAtTime(1, start);
      else fade.gain.setValueCurveAtTime(FADE_IN, start, xf);
      if (continues) fade.gain.setValueCurveAtTime(FADE_OUT, segEnd - xf, xf);
      const stopAt = Math.min(segEnd, end + tail);
      // Vibrato retardé, micro-désaccords et portamento sur la hauteur ; vibrato de volume effacé
      // au début de la note.
      const curves = segmentCurves(ex, contour, start - t, stopAt - start, offset, rate, 0.01, vibratoMode);
      const steady = c.createGain();
      steady.gain.setValueCurveAtTime(curves.gain, start, stopAt - start);
      if (src.detune) src.detune.setValueCurveAtTime(curves.detune, start, stopAt - start);
      src.connect(steady).connect(fade).connect(env);
      src.start(start, offset);
      src.stop(stopAt);
      if (!continues) break;
      start = segEnd - xf;
      offset = loop ? loop.start : LOOP_FROM;
      first = false;
      looped = loop !== null;
    }
    // AMÉLIORATION #8 — diagnostic : ce qui sort vraiment du haut-parleur
    const listener = this.onNote ?? diagnosticListener;
    if (listener) {
      listener({
        at: t,
        now: c.currentTime,
        midi,
        mine: mine !== undefined,
        sample: source.sample,
        dynamic: mine?.dynamic,
        slot: mine?.slot,
        ratio: rate,
        velocity: Math.min(127, (velocity ?? 0.68) * 127),
        duration: sounding,
        loop: looped,
        synthVibrato: synthetic,
        missing: source.missing,
        clipped: mine?.clipped,
        peak: mine ? mine.peak : this.referencePeak(buffer),
        gainDb: mine?.gainDb,
        noiseDb: mine?.noiseDb,
        phrase,
      });
    }
    return { loop: looped };
  }

  /** Souffle : bruit filtré, marqué à l'attaque d'une note détachée, discret pendant la tenue. */
  private breath(t: number, end: number, level: number, slurredIn: boolean, midi: number, release = 0.15): void {
    const c = this.ctx;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const band = c.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = Math.min(6000, Math.max(1500, midiToFreq(midi) * 3));
    band.Q.value = 0.8;
    const gain = c.createGain();
    const hiss = level * 0.012;
    gain.gain.setValueAtTime(0, t);
    if (!slurredIn) {
      gain.gain.linearRampToValueAtTime(level * 0.05, t + 0.012);
      gain.gain.setTargetAtTime(hiss, t + 0.025, 0.04);
    } else {
      gain.gain.linearRampToValueAtTime(hiss, t + 0.04);
    }
    gain.gain.setTargetAtTime(0, end, release / 4);
    src.connect(band).connect(gain).connect(this.bus);
    src.start(t, Math.random() * 1.5);
    src.stop(end + release + 0.05);
  }
}

function whiteNoise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

/** Réponse impulsionnelle de petite salle, générée (pas de fichier à embarquer). */
export function roomImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const b = ctx.createBuffer(2, Math.floor(rate * seconds), rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let smooth = 0;
    for (let i = 0; i < d.length; i++) {
      smooth = smooth * 0.55 + (Math.random() * 2 - 1) * 0.45;
      d[i] = smooth * Math.pow(1 - i / d.length, 3.2) * (i < rate * 0.012 ? i / (rate * 0.012) : 1);
    }
  }
  return b;
}
