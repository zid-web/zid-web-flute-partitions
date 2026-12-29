import { describe, expect, it } from "vitest";
import { timeWarp } from "../expressive";
import { findPhrases, type PhraseNote, phraseMelody, PHRASING, shapeAt, shapePart } from "../phrasing";

/** Mélodie en noires de 0,5 s, mesures à 4 temps. `null` = silence. */
function tune(list: (number | null | [number, number] | [number, number, Partial<PhraseNote>])[], beat = 0.5): PhraseNote[] {
  const out: PhraseNote[] = [];
  let pos = 0;
  for (const item of list) {
    const [midi, beats, more] = Array.isArray(item) ? [item[0], item[1], item[2]] : [item, 1, undefined];
    if (midi !== null) out.push({ midi, startSec: pos * beat, seconds: beats * beat, velocity: 0.68, slurred: false, measure: Math.floor(pos / 4), beatInMeasure: pos % 4, ...more });
    pos += beats;
  }
  return out;
}
const line = [72, 74, 76, 77, 79, 81, 79, 77];
const middle = (s: readonly number[]) => s[1];

describe("fin des phrases", () => {
  it("coupe aux silences et après les notes longues, pas au milieu d'un trait", () => {
    const notes = tune([...line, [76, 4], ...line, null, null, ...line]);
    expect(findPhrases(notes)).toEqual([[0, 8], [9, 16], [17, 24]]);
  });

  it("ne coupe jamais une liaison, et suit une respiration écrite", () => {
    const slurred = tune(Array.from({ length: 12 }, (_, i) => [72 + (i % 5), 1, { slurred: i !== 11 }] as [number, number, Partial<PhraseNote>]));
    expect(findPhrases(slurred)).toEqual([[0, 11]]);
    const breathed = tune([...line.map((m, i) => [m, 1, { breath: i === 5 }] as [number, number, Partial<PhraseNote>]), ...line]);
    expect(findPhrases(breathed)[0]).toEqual([0, 5]);
  });

  it("tient dans un souffle même sans aucun repère, et couvre toutes les notes", () => {
    const notes = tune(Array.from({ length: 200 }, (_, i) => 70 + (i % 7)));
    const phrases = findPhrases(notes);
    expect(phrases[0][0]).toBe(0);
    expect(phrases[phrases.length - 1][1]).toBe(199);
    phrases.forEach(([a, b], k) => {
      if (k) expect(a).toBe(phrases[k - 1][1] + 1);
      expect((b - a + 1) * 0.5).toBeLessThanOrEqual(PHRASING.longest + 2);
    });
  });

  it("reste rapide sur une longue partie", () => {
    const notes = tune(Array.from({ length: 6000 }, (_, i) => 70 + (i % 7)), 0.1);
    const t = performance.now();
    phraseMelody(notes);
    expect(performance.now() - t).toBeLessThan(1500);
  });
});

describe("volume de la ligne", () => {
  it("monte vers la note haute et retombe en fin de phrase", () => {
    const { notes } = phraseMelody(tune([...line, [72, 4]]));
    expect(middle(notes[5].shape)).toBeGreaterThan(middle(notes[0].shape) + 2);
    expect(notes[8].shape[2]).toBeLessThan(middle(notes[5].shape) - 3);
  });

  it("garde le volume moyen du morceau et ne dépasse jamais l'écart permis", () => {
    const src = tune([...line, [96, 4], ...line, [60, 4], null, ...line]);
    const { notes } = phraseMelody(src);
    let sum = 0;
    let total = 0;
    notes.forEach((n, i) => {
      for (const v of n.shape) expect(Math.abs(v)).toBeLessThanOrEqual(PHRASING.max);
      sum += middle(n.shape) * src[i].seconds;
      total += src[i].seconds;
    });
    expect(Math.abs(sum / total)).toBeLessThan(0.3);
  });

  it("s'efface devant une nuance écrite", () => {
    const range = (velocity: (i: number) => number) => {
      const { notes } = phraseMelody(tune(Array.from({ length: 8 }, (_, i) => [74, 1, { velocity: velocity(i) }] as [number, number, Partial<PhraseNote>])));
      const v = notes.flatMap((n) => [...n.shape]);
      return Math.max(...v) - Math.min(...v);
    };
    expect(range((i) => 0.5 + i * 0.04)).toBeLessThan(0.7 * range(() => 0.68));
  });

  it("une liaison finit plus doucement qu'elle ne commence", () => {
    const { notes } = phraseMelody(tune([74, [74, 1, { slurred: true }], 74, 74, 74, 74, 74, 74]));
    expect(middle(notes[2].shape)).toBeLessThan(middle(notes[1].shape));
  });

  it("un ornement suit la courbe de sa note", () => {
    const s = [0, 2, -1] as const;
    expect(shapeAt(s, 0)).toBe(0);
    expect(shapeAt(s, 1)).toBeCloseTo(-1);
    expect(shapePart(s, 0, 1)).toEqual([0, 2, -1]);
    expect(shapePart(s, 0.5, 1)[2]).toBeCloseTo(-1);
  });
});

describe("respiration et temps", () => {
  it("raccourcit la fin de phrase, jamais une note suivie d'un silence ni une note liée", () => {
    const { notes } = phraseMelody(tune([...line, [76, 4], ...line, [76, 2], null, null, ...line]));
    expect(notes[8].gate).toBeCloseTo(0.9);
    expect(phraseMelody(tune([...line, [76, 1.6], ...line])).notes[8].gate).toBeLessThan(0.9);
    expect(notes[17].gate).toBeUndefined();
    notes.forEach((n) => expect(n.gate ?? 1).toBeGreaterThanOrEqual(0.7));
  });

  it("élargit un peu la fin des phrases, davantage la dernière, sans déplacer le début", () => {
    const src = tune([...line, [76, 4], ...line, [72, 4]]);
    const p = phraseMelody(src);
    const warp = timeWarp({ fermatas: [], tempoChanges: p.tempoChanges });
    expect(warp(2)).toBe(2);
    const first = warp(6) - 6;
    expect(first).toBeGreaterThan(0.02);
    expect(first).toBeLessThan(0.08);
    expect(warp(12) - 12 - first).toBeGreaterThan(first);
    expect(warp(12) - 12).toBeLessThan(0.45);
  });

  it("n'ajoute rien à un ralenti ou à un point d'orgue écrits", () => {
    const src = tune([...line, [76, 4]]);
    expect(phraseMelody(src, { fermatas: [], tempoChanges: [{ from: 4, to: 6, factor: 1.4 }] }).tempoChanges).toEqual([]);
    expect(phraseMelody(src, { fermatas: [{ at: 4, seconds: 2 }], tempoChanges: [] }).tempoChanges).toEqual([]);
  });

  it("accepte une partition vide ou d'une seule note", () => {
    expect(phraseMelody([])).toEqual({ notes: [], phrases: [], tempoChanges: [] });
    expect(phraseMelody(tune([72])).notes).toHaveLength(1);
  });
});
