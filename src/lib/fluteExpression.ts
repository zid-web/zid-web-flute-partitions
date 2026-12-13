import { midiToFreq } from "./notes";

/**
 * Expression de la flûte échantillonnée (mode « Écouter »), calculs purs (pas d'audio) :
 * - vibrato retardé : les enregistrements (VSCO-2 « susvib ») vibrent dès l'attaque, toujours de la
 *   même façon. On mesure leur vibrato (`vibratoContour`) pour l'effacer au début de la note
 *   (son droit), puis on le laisse revenir peu à peu : c'est le vrai vibrato du flûtiste, retardé ;
 * - micro-désaccords : petit écart de justesse propre à chaque note et lente dérive (quelques cents) ;
 * - portamento : une note liée part un peu de la hauteur de la précédente et y glisse vite ;
 * - variations : volume, attaque, brillance, retard et ampleur du vibrato changent un peu à chaque
 *   note ; les notes longues s'enflent puis se retirent légèrement (messa di voce) ;
 * - brillance : fréquence de coupure du filtre selon la nuance et le registre (harmoniques
 *   contrôlées : piano = son rond, forte = plus d'harmoniques).
 */

/** Vibrato mesuré d'un enregistrement : écart de hauteur (cents) et correction de volume, par trame. */
export interface Contour {
  /** Pas entre trames (secondes de l'enregistrement). */
  hop: number;
  /** Instant (secondes) de la première trame. */
  start: number;
  /** Oscillation de hauteur autour de la tendance lente, en cents. */
  cents: Float32Array;
  /** Gain qui efface l'oscillation de volume (tendance / volume instantané). */
  gain: Float32Array;
}

function movingAverage(v: Float32Array, half: number): Float32Array {
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(v.length - 1, i + half); k++) {
      sum += v[k];
      n++;
    }
    out[i] = sum / n;
  }
  return out;
}

/**
 * Mesure le vibrato d'un enregistrement de hauteur connue : période cherchée à ±5 % de la note
 * (différence de YIN, interpolation parabolique), sur plusieurs périodes pour la précision dans
 * l'aigu ; la tendance lente (0,4 s) est retirée pour ne garder que l'oscillation.
 */
export function vibratoContour(data: Float32Array, sampleRate: number, midi: number, hop = 0.02): Contour {
  const period = sampleRate / midiToFreq(midi);
  const lag0 = period * Math.max(1, Math.round(256 / period));
  const span = Math.ceil(lag0 * 0.05) + 1;
  const win = 512;
  const step = Math.max(1, Math.round(hop * sampleRate));
  const frames = Math.max(0, Math.floor((data.length - win - lag0 - span - 1) / step));
  const pitch = new Float32Array(frames);
  const rms = new Float32Array(frames);
  const lo = Math.max(1, Math.floor(lag0 - span));
  const hi = Math.ceil(lag0 + span);
  const d = new Float32Array(hi - lo + 1);
  for (let f = 0; f < frames; f++) {
    const i0 = f * step;
    let energy = 0;
    for (let i = i0; i < i0 + win; i++) energy += data[i] * data[i];
    rms[f] = Math.sqrt(energy / win);
    for (let L = lo; L <= hi; L++) {
      let sum = 0;
      for (let i = i0; i < i0 + win; i++) {
        const diff = data[i] - data[i + L];
        sum += diff * diff;
      }
      d[L - lo] = sum;
    }
    let best = 1;
    for (let k = 1; k < d.length - 1; k++) if (d[k] < d[best]) best = k;
    const a = d[best - 1];
    const b = d[best];
    const c = d[best + 1];
    const den = a - 2 * b + c;
    const lag = lo + best + (den > 0 ? (0.5 * (a - c)) / den : 0);
    pitch[f] = 1200 * Math.log2(lag0 / lag);
  }
  const half = Math.max(1, Math.round(0.2 / hop));
  const trend = movingAverage(pitch, half);
  const level = movingAverage(rms, half);
  const peak = rms.reduce((m, v) => Math.max(m, v), 0);
  const cents = new Float32Array(frames);
  const gain = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const audible = rms[f] > peak * 0.05;
    cents[f] = audible ? Math.max(-60, Math.min(60, pitch[f] - trend[f])) : 0;
    gain[f] = audible ? Math.max(0.6, Math.min(1.6, level[f] / rms[f])) : 1;
  }
  // centre de la fenêtre comparée (x[i] et x[i + période])
  return { hop: step / sampleRate, start: (win + lag0) / 2 / sampleRate, cents, gain };
}

// AMÉLIORATION #2 — vibrato de synthèse (choisi note par note dans « Ma flûte »).

/**
 * Ampleur du vibrato enregistré (écart type en cents, attaque exclue). Indication seulement (tests,
 * mesures) : la décision d'ajouter un vibrato de synthèse est un réglage manuel par note.
 */
export function vibratoStrength(c: Contour): number {
  const from = Math.ceil(0.3 / c.hop);
  let sum = 0;
  let n = 0;
  for (let i = from; i < c.cents.length; i++) {
    if (c.gain[i] === 1 && c.cents[i] === 0) continue; // silence
    sum += c.cents[i] * c.cents[i];
    n++;
  }
  return n ? Math.sqrt(sum / n) : 0;
}

export const SYNTH_VIBRATO = {
  /** Fréquence (Hz) et profondeur (± cents) du vibrato. */
  rate: 5,
  depth: 8,
  /** Fondu d'entrée après l'attaque (s). */
  fadeIn: 0.3,
  /** Second LFO, lent, qui rend le vibrato irrégulier : fréquence (Hz), part de variation. */
  slowRate: 0.1,
  slowDepth: 0.3,
  slowRateDepth: 0.06,
} as const;

/**
 * Vibrato de synthèse (cents) `t` s après le début de la note : sinusoïde de 5 Hz, ±8 cents, qui
 * entre en 300 ms après l'attaque ; un LFO lent (0,1 Hz, sur l'horloge du morceau `clock + t`) fait
 * varier sa profondeur et sa vitesse.
 */
export function synthVibrato(e: NoteExpression, t: number): number {
  const v = SYNTH_VIBRATO;
  const k = Math.max(0, Math.min(1, (t - e.attack) / v.fadeIn));
  if (k === 0) return 0;
  const fade = k * k * (3 - 2 * k);
  const w = 2 * Math.PI * v.slowRate;
  const slowPhase = w * (e.clock + t);
  const slow = Math.sin(slowPhase);
  // phase = ∫ 2π·rate·(1 + slowRateDepth·sin(w·τ)) dτ, calculée exactement (pas de saut de phase)
  const phase =
    e.vibratoPhase +
    2 * Math.PI * v.rate * (t - (v.slowRateDepth / w) * (Math.cos(slowPhase) - Math.cos(w * e.clock)));
  return fade * v.depth * (1 + v.slowDepth * slow) * Math.sin(phase);
}

/** Valeur interpolée d'une trame du contour à l'instant `pos` (secondes de l'enregistrement). */
export function contourAt(c: Contour, pos: number): { cents: number; gain: number } {
  const x = (pos - c.start) / c.hop;
  const n = c.cents.length;
  if (n === 0 || x < 0 || x > n - 1) return { cents: 0, gain: 1 };
  const i = Math.min(n - 2, Math.floor(x));
  const f = n === 1 ? 0 : x - i;
  const j = Math.min(n - 1, i + 1);
  return {
    cents: c.cents[i] + (c.cents[j] - c.cents[i]) * f,
    gain: c.gain[i] + (c.gain[j] - c.gain[i]) * f,
  };
}

/** Générateur pseudo-aléatoire reproductible (tests). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface NoteExpression {
  /** Écart de justesse propre à la note (cents). */
  detune: number;
  /** Lente dérive de justesse : amplitudes (cents) et phases de deux ondulations. */
  drift: [number, number, number, number];
  /** Volume relatif de la note (±0,5 dB). */
  level: number;
  /** Durée de l'attaque (secondes). */
  attack: number;
  /** Début du vibrato (secondes après l'attaque) ; Infinity : note droite. */
  vibratoDelay: number;
  /** Durée d'installation du vibrato. */
  vibratoRise: number;
  /** Part du vibrato enregistré qu'on garde une fois installé (0–1). */
  vibratoDepth: number;
  /** Portamento : départ en cents sous/sur la note (0 = aucun) et durée du glissé. */
  glideFrom: number;
  glideTime: number;
  /** Fréquence de coupure du filtre de la note (Hz). */
  brightness: number;
  /** Ampleur de l'enflement des notes longues (0 = aucun). */
  swell: number;
  /** AMÉLIORATION #2 — heure de la note dans le morceau (pour le LFO lent) et phase de départ du vibrato. */
  clock: number;
  vibratoPhase: number;
}

export interface NoteContext {
  midi: number;
  /** Durée jouée (secondes). */
  duration: number;
  /** Force 0–1 (mf ≈ 0,68). */
  velocity?: number;
  /** Hauteur de la note précédente, si elle s'enchaîne (liée). */
  prevMidi?: number;
  slurredIn: boolean;
  /** Heure (secondes) de la note : le LFO lent du vibrato de synthèse suit l'horloge du morceau. */
  clock?: number;
}

/** AMÉLIORATION #7 — variations de chaque note : justesse (± cents) et volume (± dB). */
export const RANDOM_CENTS = 3;
export const RANDOM_DB = 0.5;

/** AMÉLIORATION #6 — durée du portamento d'une note liée (secondes). */
export const PORTAMENTO = 0.025;

/**
 * AMÉLIORATION #6 — durée de l'extinction d'après la partition : note courte ou staccato 80 ms
 * (le son est coupé tôt), note longue tenue 250 ms, note liée à la suivante 60 ms (elle s'efface
 * sous la note suivante, qui entre sans réattaque), sinon 150 ms.
 */
export function releaseFor(sounding: number, gate: number | undefined, legato: boolean): number {
  if ((gate !== undefined && gate < 0.75) || sounding < 0.25) return 0.08;
  if (legato) return 0.06;
  if (sounding >= 1) return 0.25;
  return 0.15;
}

/** Note plus courte : pas de vibrato (comme un flûtiste dans un trait rapide). */
export const SHORT_NOTE = 0.4;

/** Fréquence de coupure : plus d'harmoniques dans la nuance forte, son rond dans la nuance douce. */
export function brightnessHz(midi: number, velocity = 0.68): number {
  const harmonics = 4 + 10 * Math.max(0, Math.min(1, velocity));
  return Math.max(2200, Math.min(12000, midiToFreq(midi) * harmonics));
}

export function noteExpression(n: NoteContext, random: () => number = Math.random): NoteExpression {
  const r = (lo: number, hi: number) => lo + (hi - lo) * random();
  const velocity = n.velocity ?? 0.68;
  const interval = n.prevMidi === undefined ? 0 : n.midi - n.prevMidi;
  // AMÉLIORATION #6 — note liée : portamento de 25 ms depuis la hauteur de la précédente
  const glide = n.slurredIn && interval !== 0 && Math.abs(interval) <= 12;
  const long = n.duration >= SHORT_NOTE;
  return {
    // AMÉLIORATION #7 — randomisation légère : ±3 cents, ±0,5 dB à chaque note
    detune: r(-RANDOM_CENTS, RANDOM_CENTS),
    drift: [r(1, 2.5), r(0, 2 * Math.PI), r(0.5, 1.5), r(0, 2 * Math.PI)],
    level: Math.pow(10, r(-RANDOM_DB, RANDOM_DB) / 20),
    attack: n.slurredIn ? r(0.025, 0.04) : r(0.01, 0.022),
    vibratoDelay: long ? Math.min(r(0.18, 0.36), n.duration * 0.4) : Infinity,
    vibratoRise: r(0.35, 0.6),
    // un peu plus de vibrato dans la nuance forte
    vibratoDepth: long ? Math.min(1, r(0.7, 0.9) + 0.15 * velocity) : 0,
    glideFrom: glide ? -interval * 100 : 0,
    glideTime: glide ? Math.min(PORTAMENTO, n.duration * 0.3) : 0,
    brightness: brightnessHz(n.midi, velocity) * r(0.92, 1.08),
    swell: n.duration >= 1.2 ? r(0.06, 0.12) : 0,
    clock: n.clock ?? 0,
    vibratoPhase: r(0, 2 * Math.PI),
  };
}

/** Part du vibrato enregistré à effacer, `t` secondes après le début de la note (1 = son droit). */
export function flatten(e: NoteExpression, t: number): number {
  if (t <= e.vibratoDelay) return 1;
  const k = Math.min(1, (t - e.vibratoDelay) / e.vibratoRise);
  const smooth = k * k * (3 - 2 * k);
  return 1 - smooth * e.vibratoDepth;
}

/** Écart de hauteur voulu (cents), hors vibrato : justesse propre, dérive, portamento. */
export function pitchOffset(e: NoteExpression, t: number): number {
  const [a1, p1, a2, p2] = e.drift;
  let cents = e.detune + a1 * Math.sin(2 * Math.PI * 0.23 * t + p1) + a2 * Math.sin(2 * Math.PI * 0.61 * t + p2);
  if (e.glideTime > 0 && t < e.glideTime) {
    const k = t / e.glideTime;
    cents += e.glideFrom * (1 - k * k * (3 - 2 * k));
  }
  return cents;
}

/** Volume de la note au cours du temps (variation propre + enflement des notes longues). */
export function levelAt(e: NoteExpression, t: number, duration: number): number {
  const k = Math.max(0, Math.min(1, t / duration));
  // enfle jusqu'aux 45 % de la note puis se retire un peu
  const swell = e.swell * (k < 0.45 ? Math.sin((Math.PI / 2) * (k / 0.45)) : 1 - 0.6 * ((k - 0.45) / 0.55));
  return e.level * (1 + swell);
}

/**
 * Traitement du vibrato d'un enregistrement :
 * - « delayed » (flûte de référence) : vibrato enregistré atténué au début de la note puis rendu peu à
 *   peu (correction de hauteur et de volume d'après le contour mesuré) ;
 * - « synthetic » (« Ma flûte », case oui) : vibrato de synthèse SUPERPOSÉ à l'enregistrement, laissé
 *   tel quel — d'où le conseil d'enregistrer la note droite ;
 * - « natural » (« Ma flûte », case non) : vibrato naturel de l'enregistrement joué tel quel.
 * On ne prétend pas effacer un vibrato enregistré : la correction ne porte que sur la hauteur et le
 * volume mesurés, pas sur le timbre.
 */
export type VibratoMode = "delayed" | "synthetic" | "natural";

/**
 * Courbes d'un morceau d'enregistrement joué de `from` à `from + length` (secondes dans la note),
 * lu à partir de `offset` (secondes de l'enregistrement) à la vitesse `rate` : hauteur (cents, pour
 * `detune`) et volume, une valeur tous les `step` s.
 */
export function segmentCurves(
  e: NoteExpression,
  contour: Contour | undefined,
  from: number,
  length: number,
  offset: number,
  rate: number,
  step = 0.01,
  mode: VibratoMode = "delayed",
): { detune: Float32Array; gain: Float32Array } {
  const n = Math.max(2, Math.ceil(length / step) + 1);
  const detune = new Float32Array(n);
  const gain = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = from + (i * length) / (n - 1);
    // AMÉLIORATION #2 — « Ma flûte » : enregistrement joué tel quel, plus le vibrato de synthèse
    // si la case est cochée ; flûte de référence : vibrato retardé.
    const w = mode === "delayed" ? flatten(e, t) : 0;
    const v = contour && w > 0 ? contourAt(contour, offset + (t - from) * rate) : { cents: 0, gain: 1 };
    detune[i] = pitchOffset(e, t) + (mode === "synthetic" ? synthVibrato(e, t) : 0) - w * v.cents;
    gain[i] = 1 + w * (v.gain - 1);
  }
  return { detune, gain };
}
