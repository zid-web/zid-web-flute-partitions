/**
 * Mesures d'une prise de flûte (pures, testées) : début, établissement, tenue, niveau, justesse.
 * Pour les prises importées ; celles de VSCO sont mesurées par `scripts/flute_library.py`.
 */
import { midiToFreq } from "../lib/notes";

export interface TakeMeasure {
  /** Début du son dans l'enregistrement (s). */
  onset: number;
  /** À partir du début : son établi, fin de la tenue (s). */
  ready: number;
  end: number;
  cents: number;
  /** Gain d'égalisation (même volume moyen pour toutes les prises : la partition fixe le volume). */
  gain: number;
}

export const TARGET_RMS = 0.12;

/** Volume (RMS) par fenêtres de `win` secondes. */
export function envelope(x: Float32Array, rate: number, win = 0.01): Float32Array {
  const w = Math.max(1, Math.round(rate * win));
  const out = new Float32Array(Math.floor(x.length / w));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let k = i * w; k < (i + 1) * w; k++) s += x[k] * x[k];
    out[i] = Math.sqrt(s / w);
  }
  return out;
}

/** Plus long passage où le volume reste régulier (2,5 dB), entre `from` et `to` (s). */
export function evenSpan(levels: Float32Array, step: number, from: number, to: number): [number, number] | undefined {
  let best: [number, number] | undefined;
  const last = Math.min(levels.length - 1, Math.floor(to / step) - 1);
  for (let i = Math.ceil(from / step); i <= last; i++) {
    let low = levels[i];
    let high = levels[i];
    let j = i;
    while (j <= last && Math.max(high, levels[j]) <= 1.334 * Math.min(low, levels[j])) {
      low = Math.min(low, levels[j]);
      high = Math.max(high, levels[j]);
      j++;
    }
    if (!best || (j - i) * step > best[1] - best[0]) best = [i * step, j * step];
  }
  return best;
}

/** Amplitude de la composante de fréquence `f` (fenêtre de Hann). */
export function partial(x: Float32Array, rate: number, f: number, from = 0, to = x.length): number {
  const n = to - from;
  if (n < 2) return 0;
  const w = (2 * Math.PI * f) / rate;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const v = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
    re += v * Math.cos(w * i);
    im += v * Math.sin(w * i);
  }
  return (4 * Math.hypot(re, im)) / n;
}

/** Écart (cents) entre la hauteur jouée et `midi`, cherché à ±`span` cents. */
export function centsOffset(x: Float32Array, rate: number, midi: number, from = 0, to = x.length, span = 100): number {
  const f0 = midiToFreq(midi);
  // Au plus 0,35 s : assez pour quelques cents de précision, et rapide.
  const end = Math.min(to, from + Math.round(rate * 0.35));
  const score = (c: number) => {
    const r = Math.pow(2, c / 1200);
    return partial(x, rate, f0 * r, from, end) + partial(x, rate, 2 * f0 * r, from, end) + partial(x, rate, 3 * f0 * r, from, end);
  };
  let best = 0;
  let bestScore = -1;
  for (let c = -span; c <= span; c += 10) {
    const s = score(c);
    if (s > bestScore) [best, bestScore] = [c, s];
  }
  for (const step of [4, 1]) {
    const center = best;
    for (let c = center - 2 * step; c <= center + 2 * step; c += step) {
      const s = score(c);
      if (s > bestScore) [best, bestScore] = [c, s];
    }
  }
  return best;
}

/** Mesure une prise ; null si l'enregistrement est vide. */
export function measureTake(x: Float32Array, rate: number, midi: number): TakeMeasure | null {
  const env = envelope(x, rate);
  let top = 0;
  for (const v of env) top = Math.max(top, v);
  if (top < 1e-5) return null;
  const first = env.findIndex((v) => v > top * 0.05);
  const ready = env.findIndex((v) => v > top * 0.5);
  let last = env.length - 1;
  while (last > ready && env[last] < top * 0.5) last--;
  let sum = 0;
  for (let i = ready; i <= last; i++) sum += env[i] * env[i];
  const rms = Math.sqrt(sum / (last - ready + 1));
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const settle = Math.min(ready + 2, last);
  return {
    onset: Math.max(0, first * 0.01 - 0.005),
    ready: (ready - first) * 0.01,
    end: (last + 1 - first) * 0.01,
    cents: centsOffset(x, rate, midi, Math.round(settle * 0.01 * rate), Math.round((last + 1) * 0.01 * rate)),
    gain: Math.min(TARGET_RMS / rms, 0.95 / peak),
  };
}

/** Énergie des harmoniques 1 à `count` d'une note tenue, sur une demi-seconde à partir de `from` (s). */
export function harmonicEnergies(samples: Float32Array, rate: number, hz: number, from: number, to: number, count = 12): Float32Array {
  const start = Math.max(0, Math.round(from * rate));
  const size = Math.max(0, Math.min(samples.length, Math.round(Math.min(to, from + 0.5) * rate)) - start);
  const out = new Float32Array(count);
  for (let h = 1; h <= count && h * hz < rate / 2; h++) {
    const w = (2 * Math.PI * h * hz) / rate;
    let re = 0;
    let im = 0;
    for (let i = 0; i < size; i++) {
      const v = samples[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
      re += v * Math.cos(w * i);
      im += v * Math.sin(w * i);
    }
    out[h - 1] = re * re + im * im;
  }
  return out;
}
