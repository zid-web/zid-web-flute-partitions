/**
 * Mesures acoustiques d'une note (pures, testées), pour comparer objectivement un moteur sonore à une
 * vraie flûte : justesse, harmoniques, brillance et son évolution, attaque, extinction, souffle, niveau.
 */
import { midiToFreq } from "../lib/notes";
import { centsOffset, envelope, partial } from "./takeAnalysis";

export interface SoundQuality {
  /** Fréquence fondamentale (Hz) et écart de justesse (cents). */
  f0: number;
  cents: number;
  /** Harmoniques 2 à 8, en dB par rapport à la fondamentale. */
  harmonics: number[];
  /** Centre de gravité du spectre (Hz) et sa variation pendant la tenue (%). */
  centroid: number;
  centroidChange: number;
  /** Du début au son établi, et de la fin de la tenue au silence (ms). */
  attackMs: number;
  releaseMs: number;
  /** Souffle : énergie hors des harmoniques, en dB par rapport à l'énergie des harmoniques. */
  breathDb: number;
  /** Volume moyen de la tenue (dBFS), crête (0–1), part d'échantillons saturés (%). */
  levelDb: number;
  peak: number;
  clippedPercent: number;
}

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-9));

/** Transformée de Fourier rapide sur place (taille puissance de 2). */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k);
      const s = Math.sin(a * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const x = re[j] * c - im[j] * s;
        const y = re[j] * s + im[j] * c;
        re[j] = re[i] - x;
        im[j] = im[i] - y;
        re[i] += x;
        im[i] += y;
      }
    }
  }
}

/** Amplitudes du spectre (fenêtre de Hann) à partir de l'échantillon `from`. */
export function spectrum(x: Float32Array, from: number, size: number): Float64Array {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) re[i] = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  fft(re, im);
  const out = new Float64Array(size / 2);
  for (let i = 0; i < out.length; i++) out[i] = (4 * Math.hypot(re[i], im[i])) / size;
  return out;
}

function centroidOf(s: Float64Array, rate: number): number {
  let num = 0;
  let den = 0;
  for (let i = 1; i < s.length; i++) {
    const p = s[i] * s[i];
    num += p * ((i * rate) / (2 * s.length));
    den += p;
  }
  return den > 0 ? num / den : 0;
}

/** Analyse une note jouée seule ; null si le son est vide. */
export function analyseSound(x: Float32Array, rate: number, midi: number): SoundQuality | null {
  const env = envelope(x, rate, 0.005);
  let top = 0;
  for (const v of env) top = Math.max(top, v);
  if (top < 1e-5) return null;
  // volume tenu : médiane des instants où la note sonne
  const loud = [...env].filter((v) => v > top * 0.3).sort((a, b) => a - b);
  const held = loud[loud.length >> 1];
  const first = env.findIndex((v) => v > held * 0.1);
  const ready = env.findIndex((v) => v > held * 0.8);
  let last = env.length - 1;
  while (last > ready && env[last] < held * 0.7) last--;
  let silent = last;
  while (silent < env.length - 1 && env[silent] > held * 0.1) silent++;
  const from = Math.round(ready * 0.005 * rate);
  const to = Math.max(from + 256, Math.round((last + 1) * 0.005 * rate));

  const cents = centsOffset(x, rate, midi, from, to);
  const f0 = midiToFreq(midi) * Math.pow(2, cents / 1200);
  // Au plus 0,35 s : un vibrato ample étalerait les harmoniques aiguës sur une fenêtre plus longue.
  const probe = Math.min(to, from + Math.round(0.35 * rate));
  // chaque harmonique est cherchée à ±15 cents : le vibrato la déplace
  const strength = (h: number) => {
    let best = 0;
    for (let c = -15; c <= 15; c += 5) best = Math.max(best, partial(x, rate, f0 * h * Math.pow(2, c / 1200), from, probe));
    return best;
  };
  const fundamental = strength(1);
  const harmonics: number[] = [];
  for (let h = 2; h <= 8 && f0 * h < rate / 2.2; h++) harmonics.push(db(strength(h) / Math.max(fundamental, 1e-9)));

  const size = to - from >= 8192 ? 8192 : to - from >= 4096 ? 4096 : 2048;
  const bin = rate / size;
  const centroids: number[] = [];
  let tonal = 0;
  let breath = 0;
  for (let i = from; i === from || i + size <= to; i += size / 2) {
    const s = spectrum(x, i, size);
    centroids.push(centroidOf(s, rate));
    for (let k = Math.ceil(150 / bin); k < s.length && k * bin < 12000; k++) {
      const h = Math.round((k * bin) / f0);
      const off = Math.abs(k * bin - h * f0);
      // largeur d'une raie : fenêtre de Hann, plus l'étalement du vibrato
      if (h >= 1 && off < 3 * bin + 0.012 * h * f0) tonal += s[k] * s[k];
      else breath += s[k] * s[k];
    }
  }
  const mean = centroids.reduce((a, b) => a + b, 0) / centroids.length;
  const spread = Math.sqrt(centroids.reduce((a, b) => a + (b - mean) ** 2, 0) / centroids.length);
  let peak = 0;
  let clipped = 0;
  for (const v of x) {
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
  }
  return {
    f0,
    cents,
    harmonics,
    centroid: mean,
    centroidChange: mean > 0 ? (100 * spread) / mean : 0,
    attackMs: Math.max(0, ready - first) * 5,
    releaseMs: Math.max(0, silent - last) * 5,
    breathDb: 10 * Math.log10(Math.max(breath, 1e-18) / Math.max(tonal, 1e-18)),
    levelDb: db(held),
    peak,
    clippedPercent: (100 * clipped) / x.length,
  };
}

/** Écart moyen des harmoniques (dB) entre deux sons : 0 = même timbre. */
export function timbreDistance(a: SoundQuality, b: SoundQuality): number {
  // sous −50 dB, une harmonique ne s'entend plus : ses écarts ne comptent pas
  const n = Math.min(a.harmonics.length, b.harmonics.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(Math.max(-50, a.harmonics[i]) - Math.max(-50, b.harmonics[i]));
  return n ? sum / n : 0;
}

/** Spectrogramme : `cols` colonnes de `rows` valeurs en dB (0 = plus fort), graves d'abord, jusqu'à `maxHz`. */
export function spectrogram(x: Float32Array, rate: number, cols: number, rows: number, maxHz = 10000): Float32Array[] {
  const size = 2048;
  const out: Float32Array[] = [];
  let top = 1e-9;
  for (let c = 0; c < cols; c++) {
    const s = spectrum(x, Math.floor((c * Math.max(0, x.length - size)) / Math.max(1, cols - 1)), size);
    const col = new Float32Array(rows);
    for (let r = 0; r < rows; r++) {
      const a = Math.floor(((r / rows) * maxHz * size) / rate);
      const b = Math.max(a + 1, Math.floor((((r + 1) / rows) * maxHz * size) / rate));
      for (let k = a; k < b && k < s.length; k++) col[r] = Math.max(col[r], s[k]);
      top = Math.max(top, col[r]);
    }
    out.push(col);
  }
  for (const col of out) for (let r = 0; r < rows; r++) col[r] = db(col[r] / top);
  return out;
}
