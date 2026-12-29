/**
 * Phrasé de « Écouter » (logique pure, testée) : où finissent les phrases, comment le volume suit la
 * ligne, où respirer, où prendre un peu de temps. Tout s'ajoute à ce qui est écrit : une nuance, un
 * soufflet ou un accent de la partition gardent toujours la priorité.
 *
 * D'où viennent les valeurs (mesures : `bench/phrases_reelles.py`, 7 phrases liées et 8 détachées d'un
 * flûtiste du Philharmonia, toutes en mezzo-forte) :
 *  - volume selon la hauteur : +0,35 dB par demi-ton dans les phrases liées (+0,87 détachées) ; le
 *    moteur en fait déjà 0,1. MESURÉ ;
 *  - arche de phrase, appuis, fins de liaison adoucies, élargissement final : usages d'interprétation
 *    courants. Ces exercices ne permettent pas de les mesurer : valeurs prudentes, CHOISIES.
 */
import type { ExpressiveMarks } from "./expressive";

/** Note de la mélodie, aux instants écrits (s). */
export interface PhraseNote {
  midi: number;
  startSec: number;
  seconds: number;
  velocity: number;
  /** Liée à la suivante. */
  slurred?: boolean;
  accent?: boolean;
  gate?: number;
  /** Respiration écrite après la note. */
  breath?: boolean;
  measure: number;
  /** Position dans la mesure, en noires. */
  beatInMeasure: number;
}

/** Volume ajouté (dB) au début, vers le milieu (`SHAPE_MIDDLE`) et à la fin d'une note. */
export type Shape = readonly [number, number, number];
export const SHAPE_MIDDLE = 0.45;

export interface PhrasedNote {
  shape: Shape;
  /** Part jouée de la durée, si une respiration la raccourcit. */
  gate?: number;
}

export interface Phrasing {
  notes: PhrasedNote[];
  /** Phrases : première et dernière note. */
  phrases: [number, number][];
  /** Petits élargissements en fin de phrase, dans le même langage que les rit. écrits. */
  tempoChanges: ExpressiveMarks["tempoChanges"];
}

export const PHRASING = {
  /** dB par demi-ton, en plus de ce que fait déjà le moteur. */
  perSemitone: 0.25,
  contourMax: 3,
  /** Arche : début, sommet, fin (dB). */
  arch: [-1.5, 1.5, -2.5] as const,
  /** Temps fort, contretemps ; première et dernière note d'une liaison (dB). */
  downbeat: 0.6,
  offbeat: -0.5,
  slurStart: 0.5,
  slurEnd: -1,
  /** Écart maximal au volume écrit (dB). */
  max: 5,
  /** Respiration (s). */
  breath: 0.18,
  /** Élargissement en fin de phrase et à la dernière cadence (durée du dernier instant ÷ durée écrite). */
  ending: 1.12,
  cadence: 1.3,
  /** Une phrase tient dans un souffle (s). */
  shortest: 2,
  longest: 8,
};

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const endOf = (n: PhraseNote) => n.startSec + n.seconds;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

/** Envie de finir une phrase après la note `i` : silence, note longue, barre de mesure, respiration écrite. */
function boundary(notes: readonly PhraseNote[], i: number, usual: number): number {
  const n = notes[i];
  const next = notes[i + 1];
  if (n.breath) return 6;
  const rest = next.startSec - endOf(n);
  let score = -1.2;
  if (rest > 0.02) score += rest >= Math.min(0.4, 0.8 * usual) ? 3 : 1.2;
  score += clamp(Math.log2(n.seconds / usual), 0, 2) * 1.1;
  if (next.measure !== n.measure) score += 0.5;
  // on ne respire pas au milieu d'une liaison
  if (n.slurred && rest < 0.02) score -= 6;
  return score;
}

/** Découpe la mélodie en phrases qui tiennent dans un souffle (programmation dynamique). */
export function findPhrases(notes: readonly PhraseNote[]): [number, number][] {
  const count = notes.length;
  if (count === 0) return [];
  const usual = Math.max(0.05, median(notes.map((n) => n.seconds)));
  const best = new Array<number>(count + 1).fill(-Infinity);
  const from = new Array<number>(count + 1).fill(0);
  best[0] = 0;
  for (let end = 1; end <= count; end++) {
    const wish = end < count ? boundary(notes, end - 1, usual) : 0;
    for (let start = end - 1; start >= 0; start--) {
      const length = endOf(notes[end - 1]) - notes[start].startSec;
      if (length > 2 * PHRASING.longest && start < end - 1) break;
      let score = best[start] + wish;
      score -= Math.max(0, PHRASING.shortest - length) * 1.5 + Math.max(0, length - PHRASING.longest) * 0.8;
      const bars = notes[Math.min(count - 1, end)].measure - notes[start].measure;
      if (bars === 2 || bars === 4 || bars === 8) score += 0.4;
      if (score > best[end]) [best[end], from[end]] = [score, start];
    }
  }
  const out: [number, number][] = [];
  for (let end = count; end > 0; end = from[end]) out.push([from[end], end - 1]);
  return out.reverse();
}

const ease = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * clamp(x, 0, 1));

/** Phrasé d'une mélodie. `marks` : points d'orgue et ralentis écrits, auxquels on n'ajoute rien. */
export function phraseMelody(notes: readonly PhraseNote[], marks?: ExpressiveMarks): Phrasing {
  const phrases = findPhrases(notes);
  const usual = Math.max(0.05, median(notes.map((n) => n.seconds)));
  const center = median(notes.map((n) => n.midi));
  const out: PhrasedNote[] = notes.map(() => ({ shape: [0, 0, 0] }));
  const tempoChanges: Phrasing["tempoChanges"] = [];
  let weighted = 0;
  let total = 0;
  const raw: [number, number, number][] = [];

  for (const [a, b] of phrases) {
    const t0 = notes[a].startSec;
    const length = Math.max(0.01, endOf(notes[b]) - t0);
    // sommet : la note haute, longue ou appuyée, entre le premier quart et les quatre cinquièmes
    let peak = t0 + 0.6 * length;
    let top = -Infinity;
    let low = Infinity;
    let high = -Infinity;
    for (let i = a; i <= b; i++) {
      const n = notes[i];
      if (!n.accent) [low, high] = [Math.min(low, n.velocity), Math.max(high, n.velocity)];
      const x = (n.startSec - t0) / length;
      const weight = n.midi + 2 * Math.log2(Math.max(0.05, n.seconds) / usual) + (n.beatInMeasure < 0.01 ? 1 : 0);
      if (x >= 0.25 && x <= 0.8 && weight > top) [top, peak] = [weight, n.startSec + Math.min(n.seconds, 0.4 * length) / 2];
    }
    // la partition écrit déjà la nuance de cette phrase (soufflet, changement) : on s'efface
    const written = high - low > 0.03;
    const size = Math.min(1, length / 3) * (written ? 0.35 : 1);
    const [first, crest, last] = PHRASING.arch;
    const arch = (t: number) =>
      size * (t <= peak ? first + (crest - first) * ease((t - t0) / Math.max(0.01, peak - t0)) : crest + (last - crest) * ease((t - peak) / Math.max(0.01, t0 + length - peak)));

    for (let i = a; i <= b; i++) {
      const n = notes[i];
      const slurredIn = i > a && Boolean(notes[i - 1].slurred);
      let level = clamp((n.midi - center) * PHRASING.perSemitone, -PHRASING.contourMax, PHRASING.contourMax);
      if (n.beatInMeasure < 0.01) level += PHRASING.downbeat;
      else if (Math.abs(n.beatInMeasure - Math.round(n.beatInMeasure)) > 0.01) level += PHRASING.offbeat;
      if (n.slurred && !slurredIn) level += PHRASING.slurStart;
      if (slurredIn && !n.slurred && n.seconds < 1.5 * usual) level += PHRASING.slurEnd;
      // un son tenu vit : il s'ouvre un peu puis se referme
      const swell = clamp(n.seconds - 0.9, 0, 1.5) * size;
      const s: [number, number, number] = [
        level + arch(n.startSec),
        level + arch(n.startSec + SHAPE_MIDDLE * n.seconds) + swell,
        level + arch(endOf(n)) - swell / 2,
      ];
      raw[i] = s;
      weighted += s[1] * n.seconds;
      total += n.seconds;
    }

    const n = notes[b];
    const next = notes[b + 1];
    if (next && next.startSec - endOf(n) < PHRASING.breath && !n.slurred) {
      const cut = Math.min(PHRASING.breath, 0.3 * n.seconds);
      out[b].gate = Math.min(n.gate ?? 0.9, 1 - cut / n.seconds);
    }
    // élargissement : la dernière noire environ ; plus large sur la toute dernière cadence
    const to = endOf(n);
    const reach = next ? Math.min(0.9, 0.25 * length) : Math.min(2.2, 0.4 * length);
    const change = { from: to - reach, to, factor: next ? PHRASING.ending : PHRASING.cadence };
    const busy =
      marks !== undefined &&
      (marks.tempoChanges.some((c) => c.from < change.to && c.to > change.from) || marks.fermatas.some((f) => f.at < change.to && f.at + f.seconds > change.from));
    if (!busy && length > 1) tempoChanges.push(change);
  }
  // même volume moyen qu'avant : le phrasé répartit le son, il ne monte pas le morceau
  const mean = total > 0 ? weighted / total : 0;
  raw.forEach((s, i) => {
    const fit = (v: number) => clamp(v - mean, -PHRASING.max, PHRASING.max);
    out[i].shape = [fit(s[0]), fit(s[1]), fit(s[2])];
  });
  return { notes: out, phrases, tempoChanges };
}

/** Volume ajouté (dB) à la fraction `u` de la note. */
export function shapeAt(s: Shape, u: number): number {
  const x = clamp(u, 0, 1);
  return x <= SHAPE_MIDDLE ? s[0] + ((s[1] - s[0]) * x) / SHAPE_MIDDLE : s[1] + ((s[2] - s[1]) * (x - SHAPE_MIDDLE)) / (1 - SHAPE_MIDDLE);
}

/** Part de la note entre les fractions `u0` et `u1` (ornement développé en plusieurs notes). */
export function shapePart(s: Shape, u0: number, u1: number): Shape {
  return [shapeAt(s, u0), shapeAt(s, u0 + SHAPE_MIDDLE * (u1 - u0)), shapeAt(s, u1)];
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);

const KEY = "flute-partitions:phrase";
/** Phrasé naturel (par défaut) ou lecture stricte. */
export function loadPhrasing(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function savePhrasing(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // préférence non mémorisée
  }
}
