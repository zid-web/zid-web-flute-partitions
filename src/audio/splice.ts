/**
 * Raccords entre deux endroits d'enregistrements (logique pure, testée) : fin réelle d'une note,
 * prolongation d'une note longue, passage d'une note liée à l'autre.
 *
 * Deux sons de même hauteur mal calés s'annulent en partie pendant le fondu (creux) ou se renforcent
 * (bosse). On décale donc l'entrée du second d'une fraction de période, pour que les fondamentales
 * soient en phase au milieu du raccord.
 */

/** Position d'écoute dans une prise : canaux, fréquence d'échantillonnage, instant (s). */
export interface Spot {
  channels: Float32Array[];
  rate: number;
  at: number;
  /** Fréquence de la note dans l'enregistrement (Hz). */
  hz: number;
}

/** Fondamentale autour d'un instant : [réel, imaginaire] par voie (fenêtre de Hann, 6 périodes). */
function fundamental(s: Spot): [number, number][] {
  const half = Math.round((3 * s.rate) / s.hz);
  const mid = Math.round(s.at * s.rate);
  const w = (2 * Math.PI * s.hz) / s.rate;
  return s.channels.map((x) => {
    let re = 0;
    let im = 0;
    for (let k = -half; k <= half; k++) {
      const v = (x[mid + k] ?? 0) * (0.5 + 0.5 * Math.cos((Math.PI * k) / half));
      re += v * Math.cos(w * k);
      im -= v * Math.sin(w * k);
    }
    return [re, im];
  });
}

/**
 * Décalage (s, à ajouter à `next.at`) qui met `next` en phase avec `prev`, et ressemblance obtenue
 * (1 = les deux voies en phase, 0 = aucune).
 */
export function phaseShift(prev: Spot, next: Spot): { shift: number; match: number } {
  const a = fundamental(prev);
  const b = fundamental(next);
  let re = 0;
  let im = 0;
  let ea = 0;
  let eb = 0;
  for (let c = 0; c < Math.max(a.length, b.length); c++) {
    const [ar, ai] = a[Math.min(c, a.length - 1)];
    const [br, bi] = b[Math.min(c, b.length - 1)];
    re += ar * br + ai * bi;
    im += ai * br - ar * bi;
    ea += ar * ar + ai * ai;
    eb += br * br + bi * bi;
  }
  const size = Math.hypot(re, im);
  const match = ea > 0 && eb > 0 ? size / Math.sqrt(ea * eb) : 0;
  return { shift: Math.atan2(im, re) / (2 * Math.PI * next.hz), match };
}

const curve = (f: (x: number) => number) => Float32Array.from({ length: 33 }, (_, i) => f(i / 32));
/** Sons en phase : la somme des gains vaut 1. */
const LINEAR = { in: curve((x) => 0.5 - 0.5 * Math.cos(Math.PI * x)), out: curve((x) => 0.5 + 0.5 * Math.cos(Math.PI * x)) };
/** Sons sans rapport de phase : la somme des puissances vaut 1. */
const POWER = { in: curve((x) => Math.sin((Math.PI / 2) * x)), out: curve((x) => Math.cos((Math.PI / 2) * x)) };

export function fades(match: number): { in: Float32Array; out: Float32Array } {
  return match > 0.6 ? LINEAR : POWER;
}

/**
 * Creux du son au passage d'une note liée à l'autre (gain au plus bas). Un vrai flûtiste en a toujours
 * un : 8,5 dB en médiane d'une note à la voisine, 9,6 dB à la tierce ou quarte, 11,6 dB au-delà, le son
 * restant 45 ms sous −3 dB (`bench/phrases_reelles.py`). Sans lui, la liaison glisse comme un orgue. On
 * reste un peu en deçà, et moins encore dans un trait rapide où les creux se suivraient.
 */
export function slurDip(interval: number, seconds: number): number {
  const size = Math.abs(interval);
  const db = size <= 2 ? 6 : size <= 5 ? 7 : 8.5;
  return Math.pow(10, (-db * Math.max(0.35, Math.min(1, seconds / 0.25))) / 20);
}
/** Durée (s) de la descente avant le passage, et de la remontée après. */
export const DIP_TIME = 0.025;

/** Volume autour d'un instant, relatif au volume moyen de la prise (fenêtre assez longue pour garder le vibrato). */
export function localLevel(levels: Float32Array, step: number, at: number, width = 0.24): number {
  const a = Math.max(0, Math.floor((at - width / 2) / step));
  const b = Math.min(levels.length, Math.ceil((at + width / 2) / step));
  let sum = 0;
  for (let i = a; i < b; i++) sum += levels[i] * levels[i];
  return b > a ? Math.sqrt(sum / (b - a)) : 1;
}

/** Volume (interpolé) à un instant ; les volumes sont centrés sur leur pas. */
function levelAt(levels: Float32Array, step: number, at: number): number {
  const x = Math.max(0, Math.min(levels.length - 1, at / step - 0.5));
  const i = Math.min(levels.length - 2, Math.floor(x));
  return levels.length < 2 ? (levels[0] ?? 0) : levels[i] + (levels[i + 1] - levels[i]) * (x - i);
}

/** Largeur (s) sur laquelle on compare les volumes de part et d'autre d'un raccord dans un son tenu. */
export const LEVEL_WIDTH = 0.12;

/** Plus fort moment d'un passage. */
export function loudest(levels: Float32Array, step: number, from: number, to: number): number {
  let top = 0;
  for (let at = from; at <= to; at += step / 2) top = Math.max(top, levelAt(levels, step, at));
  return top;
}

/**
 * Départ entendu d'une prise tenue : instant où le son atteint la moitié de `reference`, cherché autour
 * de `attack`. Le repère de la prise se rapporte à son volume moyen sur plusieurs secondes ; une note
 * n'en joue que le début, parfois plus fort ou plus doux.
 */
export function heardStart(levels: Float32Array, step: number, attack: number, reference: number): number {
  for (let at = Math.max(0, attack - 0.05); at < attack + 0.08; at += 0.001) if (levelAt(levels, step, at) >= reference / 2) return at;
  return attack;
}

/**
 * Fin entendue : dernier instant où le son dépasse la moitié du plus fort de la note. `crest` : ce plus
 * fort, rapporté au volume juste avant le passage final (1 pour un son égal).
 */
export function heardEnd(levels: Float32Array, step: number, tail: number, tailEnd: number, lead: number, crest = 1): number {
  let end = tailEnd;
  // l'entrée dépend de la fin trouvée : deux passes suffisent
  for (let pass = 0; pass < 2; pass++) {
    const reference = crest * localLevel(levels, step, Math.max(tail, end - lead), LEVEL_WIDTH);
    let at = Math.min(levels.length * step, tailEnd + 0.15);
    while (at > tailEnd - 0.1 && levelAt(levels, step, at) < reference / 2) at -= 0.001;
    end = at;
  }
  return end;
}

/** Ce qu'il faut savoir d'une prise pour y entrer au milieu du son. */
export interface Held {
  /** Début et fin du son établi (s). */
  from: number;
  to: number;
  /** Sommets du vibrato (s), s'il y en a. */
  vib?: readonly number[];
}

/**
 * Où entrer dans une prise pour une note liée. La phrase avance dans les enregistrements au lieu de
 * reprendre chaque fois au même endroit (sinon chaque note sonne pareil), et le vibrato continue :
 * `nextPeak` est le délai jusqu'au prochain sommet du vibrato de la note précédente.
 */
export function entryPoint(h: Held, needed: number, clock: number, nextPeak?: number): number {
  const last = Math.max(h.from, h.to - needed);
  const room = last - h.from;
  const wanted = h.from + (room > 0.01 ? ((clock * 0.77) % 1) * room : 0);
  if (nextPeak === undefined || !h.vib?.length) return wanted;
  let best = wanted;
  let gap = Infinity;
  for (const p of h.vib) {
    const at = p - nextPeak;
    if (at < h.from || at > last + 0.02) continue;
    if (Math.abs(at - wanted) < gap) [best, gap] = [at, Math.abs(at - wanted)];
  }
  return best;
}
