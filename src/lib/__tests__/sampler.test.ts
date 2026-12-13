import { describe, expect, it } from "vitest";
import { missingNotes, TARGET_NOTES } from "../myFlute";
import { chooseSource, pickSample, sampleGain, sustainEnd, transposeCutoff } from "../sampler";

const NOTES = [60, 64, 69, 72, 76, 81, 84, 88, 93, 96];

describe("flûte échantillonnée", () => {
  it("joue chaque note de la flûte depuis l'enregistrement le plus proche (±2 demi-tons au plus)", () => {
    for (let midi = 59; midi <= 98; midi++) {
      const { sample, rate } = pickSample(midi, NOTES);
      expect(Math.abs(midi - sample)).toBeLessThanOrEqual(2);
      expect(rate).toBeCloseTo(Math.pow(2, (midi - sample) / 12), 10);
    }
  });

  it("note enregistrée : vitesse 1 ; à égalité, l'enregistrement du dessus", () => {
    expect(pickSample(69, NOTES)).toEqual({ sample: 69, rate: 1 });
    expect(pickSample(62, NOTES).sample).toBe(64);
  });

  it("plus doux dans le grave", () => {
    expect(sampleGain(60)).toBeLessThan(sampleGain(90));
  });
});

describe("fin de la partie tenue", () => {
  it("s'arrête où le son s'éteint", () => {
    const rate = 1000;
    const data = new Float32Array(3 * rate);
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      const amp = t < 2 ? 1 : Math.max(0, 1 - (t - 2) * 2); // tenue 2 s puis extinction en 0,5 s
      data[i] = amp * Math.sin(2 * Math.PI * 50 * t);
    }
    expect(sustainEnd(data, rate)).toBeGreaterThan(1.9);
    expect(sustainEnd(data, rate)).toBeLessThan(2.25);
  });
});

// AMÉLIORATION #3 — plafond de transposition
describe("« Ma flûte » d'abord, à ±2 demi-tons", () => {
  it("utilise une note enregistrée à 2 demi-tons au plus, sinon la référence (signalée)", () => {
    const mine = [69, 72];
    expect(chooseSource(70, mine, NOTES)).toEqual({ mine: true, sample: 69, missing: false });
    expect(chooseSource(74, mine, NOTES)).toEqual({ mine: true, sample: 72, missing: false });
    expect(chooseSource(75, mine, NOTES)).toEqual({ mine: false, sample: 76, missing: true });
    expect(chooseSource(60, mine, NOTES)).toEqual({ mine: false, sample: 60, missing: true });
    expect(chooseSource(90, [], NOTES)).toEqual({ mine: false, sample: 88, missing: false }); // rien d'enregistré
  });

  it("passe-bas 4000 / ratio seulement en transposant vers le haut, jamais sous 3 × la fondamentale", () => {
    expect(transposeCutoff(70, 1)).toBeNull();
    expect(transposeCutoff(68, Math.pow(2, -1 / 12))).toBeNull();
    const up = Math.pow(2, 2 / 12);
    expect(transposeCutoff(62, up)).toBeCloseTo(4000 / up, 6);
    expect(transposeCutoff(95, up)).toBeCloseTo(3 * 440 * Math.pow(2, (95 - 69) / 12), 6);
  });
});

describe("rapport « notes manquantes »", () => {
  it("regroupe les hauteurs non couvertes par la note à enregistrer", () => {
    // enregistré : La4 (69) → couvre 67–71
    expect(missingNotes([67, 69, 71, 72, 74, 60, 61, 98], [69])).toEqual([
      { target: 60, pitches: [60, 61] },
      { target: 72, pitches: [72, 74] },
      { target: 96, pitches: [98] },
    ]);
    expect(missingNotes([70, 70, 71], [69])).toEqual([]);
  });

  it("toute la tessiture (Si♭3 → Ré7) est couverte quand toutes les notes sont enregistrées", () => {
    const all = Array.from({ length: 98 - 58 + 1 }, (_, i) => 58 + i);
    expect(missingNotes(all, [...TARGET_NOTES])).toEqual([]);
  });
});
