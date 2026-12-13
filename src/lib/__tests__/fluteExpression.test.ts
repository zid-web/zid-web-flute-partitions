import { describe, expect, it } from "vitest";
import {
  brightnessHz,
  contourAt,
  flatten,
  levelAt,
  noteExpression,
  pitchOffset,
  releaseFor,
  seededRandom,
  segmentCurves,
  synthVibrato,
  vibratoContour,
  vibratoStrength,
} from "../fluteExpression";

/** La4 avec vibrato de 5 Hz (±20 cents) et 10 % de vibrato de volume. */
function vibratoTone(rate = 44100, seconds = 3) {
  const data = new Float32Array(rate * seconds);
  let phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    const cents = 20 * Math.sin(2 * Math.PI * 5 * t);
    phase += (2 * Math.PI * 440 * Math.pow(2, cents / 1200)) / rate;
    data[i] = (1 + 0.1 * Math.sin(2 * Math.PI * 5 * t)) * (Math.sin(phase) + 0.3 * Math.sin(2 * phase));
  }
  return data;
}

describe("vibrato mesuré dans un enregistrement", () => {
  const contour = vibratoContour(vibratoTone(), 44100, 69);

  it("retrouve l'oscillation de hauteur (±20 cents, 5 Hz)", () => {
    for (const t of [0.55, 0.6, 0.65, 1.05, 2.0]) {
      expect(contourAt(contour, t).cents).toBeCloseTo(20 * Math.sin(2 * Math.PI * 5 * t), -0.6); // ±2 cents
    }
  });

  it("le gain efface l'oscillation de volume", () => {
    for (const t of [0.55, 0.6, 1.3]) {
      const amp = 1 + 0.1 * Math.sin(2 * Math.PI * 5 * t);
      expect(contourAt(contour, t).gain * amp).toBeCloseTo(1, 1);
    }
  });

  it("note aiguë (Do7) aussi", () => {
    const rate = 44100;
    const data = new Float32Array(rate * 2);
    let phase = 0;
    for (let i = 0; i < data.length; i++) {
      phase += (2 * Math.PI * 2093 * Math.pow(2, (15 * Math.sin(2 * Math.PI * 5 * (i / rate))) / 1200)) / rate;
      data[i] = Math.sin(phase);
    }
    const c = vibratoContour(data, rate, 96);
    expect(contourAt(c, 1.05).cents).toBeCloseTo(15, -0.6);
  });

  it("hors de l'enregistrement : rien à corriger", () => {
    expect(contourAt(contour, -1)).toEqual({ cents: 0, gain: 1 });
    expect(contourAt(contour, 99)).toEqual({ cents: 0, gain: 1 });
  });
});

describe("expression de chaque note", () => {
  const rand = seededRandom(7);

  it("vibrato retardé : son droit au début, puis le vibrato enregistré revient", () => {
    const e = noteExpression({ midi: 72, duration: 2, slurredIn: false }, rand);
    expect(flatten(e, 0)).toBe(1);
    expect(flatten(e, e.vibratoDelay)).toBe(1);
    expect(flatten(e, e.vibratoDelay + e.vibratoRise + 0.1)).toBeCloseTo(1 - e.vibratoDepth, 6);
    expect(e.vibratoDepth).toBeGreaterThan(0.6);
    expect(e.vibratoDelay).toBeGreaterThanOrEqual(0.18);
  });

  it("note courte : jamais de vibrato", () => {
    const e = noteExpression({ midi: 72, duration: 0.2, slurredIn: false }, rand);
    expect(flatten(e, 0.15)).toBe(1);
    expect(e.swell).toBe(0);
  });

  it("portamento : une note liée part de la précédente et glisse vers la sienne", () => {
    const e = noteExpression({ midi: 74, prevMidi: 72, duration: 1, slurredIn: true }, rand);
    // AMÉLIORATION #6 — part de la hauteur de la précédente, glisse en 25 ms
    expect(e.glideFrom).toBe(-200);
    expect(e.glideTime).toBe(0.025);
    expect(pitchOffset(e, 0) - pitchOffset(e, e.glideTime)).toBeLessThan(-190);
    const tongued = noteExpression({ midi: 74, prevMidi: 72, duration: 1, slurredIn: false }, rand);
    expect(tongued.glideFrom).toBe(0);
    const leap = noteExpression({ midi: 91, prevMidi: 72, duration: 1, slurredIn: true }, rand);
    expect(leap.glideFrom).toBe(0); // saut de plus d'une octave : pas de glissé
  });

  it("micro-désaccords : quelques cents au plus", () => {
    for (let i = 0; i < 50; i++) {
      const e = noteExpression({ midi: 70, duration: 1, slurredIn: false }, rand);
      for (const t of [0, 0.3, 0.9]) expect(Math.abs(pitchOffset(e, t))).toBeLessThan(8);
    }
  });

  it("variations : deux notes identiques ne sont pas jouées pareil", () => {
    const a = noteExpression({ midi: 72, duration: 1, slurredIn: false }, rand);
    const b = noteExpression({ midi: 72, duration: 1, slurredIn: false }, rand);
    expect(a.level).not.toBe(b.level);
    expect(a.vibratoDelay).not.toBe(b.vibratoDelay);
    // AMÉLIORATION #7 — ±3 cents, ±0,5 dB
    for (let i = 0; i < 200; i++) {
      const e = noteExpression({ midi: 72, duration: 1, slurredIn: false }, rand);
      expect(Math.abs(20 * Math.log10(e.level))).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(Math.abs(e.detune)).toBeLessThanOrEqual(3);
    }
  });

  it("notes longues : enflent puis se retirent un peu", () => {
    const e = noteExpression({ midi: 72, duration: 3, slurredIn: false }, rand);
    expect(levelAt(e, 1.35, 3)).toBeGreaterThan(levelAt(e, 0, 3));
    expect(levelAt(e, 3, 3)).toBeLessThan(levelAt(e, 1.35, 3));
  });

  it("brillance : piano plus rond que forte, bornée", () => {
    expect(brightnessHz(72, 0.3)).toBeLessThan(brightnessHz(72, 0.9));
    expect(brightnessHz(60, 0.1)).toBeGreaterThanOrEqual(2200);
    expect(brightnessHz(96, 1)).toBeLessThanOrEqual(12000);
  });
});

describe("courbes d'un morceau d'enregistrement", () => {
  it("efface le vibrato enregistré au début de la note, le rend ensuite", () => {
    const contour = vibratoContour(vibratoTone(), 44100, 69);
    const e = { ...noteExpression({ midi: 69, duration: 2.5, slurredIn: false }, seededRandom(3)), detune: 0, drift: [0, 0, 0, 0] as [number, number, number, number], vibratoDepth: 1 };
    const { detune } = segmentCurves(e, contour, 0, 2.5, 0.5, 1);
    // début : detune = −vibrato enregistré → son droit
    for (const i of [5, 8, 12]) {
      expect(detune[i] + contourAt(contour, 0.5 + i * 0.01).cents).toBeCloseTo(0, 4);
    }
    // vibrato installé : plus de correction
    const late = Math.round((e.vibratoDelay + e.vibratoRise + 0.2) * 100);
    expect(detune[late]).toBeCloseTo(0, 6);
  });
});

// AMÉLIORATION #2 — vibrato de synthèse
describe("vibrato de synthèse (réglage par note)", () => {
  it("reconnaît une prise sans vibrato", () => {
    const rate = 44100;
    const straight = new Float32Array(rate * 3).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / rate));
    expect(vibratoStrength(vibratoContour(straight, rate, 69))).toBeLessThan(1);
    expect(vibratoStrength(vibratoContour(vibratoTone(), rate, 69))).toBeGreaterThan(10);
  });

  it("5 Hz, ±8 cents, entre en 300 ms après l'attaque", () => {
    const e = { ...noteExpression({ midi: 72, duration: 3, slurredIn: false }, seededRandom(5)), clock: 0 };
    expect(synthVibrato(e, e.attack)).toBe(0);
    const late = Array.from({ length: 200 }, (_, i) => synthVibrato(e, e.attack + 0.3 + i * 0.005)); // 1 s
    const max = Math.max(...late);
    expect(max).toBeGreaterThan(5);
    expect(max).toBeLessThanOrEqual(8 * 1.3 + 1e-9);
    // nombre de passages par zéro sur 1 s : ≈ 2 × 5 Hz
    let crossings = 0;
    for (let i = 1; i < late.length; i++) if (Math.sign(late[i]) !== Math.sign(late[i - 1])) crossings++;
    expect(crossings).toBeGreaterThanOrEqual(9);
    expect(crossings).toBeLessThanOrEqual(11);
    // pendant le fondu, l'ampleur reste plus faible
    const early = Array.from({ length: 20 }, (_, i) => Math.abs(synthVibrato(e, e.attack + i * 0.005)));
    expect(Math.max(...early)).toBeLessThan(max);
  });

  it("le LFO lent (0,1 Hz) fait varier la profondeur d'une note à l'autre", () => {
    const amp = (clock: number) => {
      const e = { ...noteExpression({ midi: 72, duration: 3, slurredIn: false }, seededRandom(5)), clock };
      return Math.max(...Array.from({ length: 100 }, (_, i) => Math.abs(synthVibrato(e, 0.5 + i * 0.004))));
    };
    expect(amp(2.5)).toBeGreaterThan(amp(7.5) * 1.3); // sommet puis creux du LFO lent
  });

  it("courbes : vibrato de synthèse à la place du vibrato enregistré", () => {
    const e = { ...noteExpression({ midi: 72, duration: 2, slurredIn: false }, seededRandom(9)), detune: 0, drift: [0, 0, 0, 0] as [number, number, number, number] };
    const { detune } = segmentCurves(e, undefined, 0, 2, 0, 1, 0.01, "synthetic");
    expect(detune[100]).toBeCloseTo(synthVibrato(e, 1), 4);
  });

  it("« Ma flûte » : enregistrement joué tel quel, vibrato de synthèse superposé (case oui) ou non (case non)", () => {
    const contour = vibratoContour(vibratoTone(), 44100, 69);
    const e = { ...noteExpression({ midi: 69, duration: 2.5, slurredIn: false }, seededRandom(3)), detune: 0, drift: [0, 0, 0, 0] as [number, number, number, number] };
    const syn = segmentCurves(e, contour, 0, 2.5, 0.5, 1, 0.01, "synthetic");
    const nat = segmentCurves(e, contour, 0, 2.5, 0.5, 1, 0.01, "natural");
    for (const i of [5, 40, 150]) {
      const t = i * 0.01;
      expect(syn.detune[i]).toBeCloseTo(pitchOffset(e, t) + synthVibrato(e, t), 4); // aucune correction du vibrato enregistré
      expect(nat.detune[i]).toBeCloseTo(pitchOffset(e, t), 4);
      expect(syn.gain[i]).toBe(1);
      expect(nat.gain[i]).toBe(1);
    }
  });
});

// AMÉLIORATION #6 — enveloppe pilotée par la partition
describe("extinction d'après la partition", () => {
  it("staccato ou note courte : 80 ms ; tenue : 250 ms ; liée : 60 ms", () => {
    expect(releaseFor(0.5, 0.5, false)).toBe(0.08); // staccato
    expect(releaseFor(0.2, undefined, false)).toBe(0.08); // note courte
    expect(releaseFor(2, undefined, false)).toBe(0.25); // tenue
    expect(releaseFor(2, 1, true)).toBe(0.06); // liée à la suivante
    expect(releaseFor(0.6, 0.75, false)).toBe(0.15); // louré : jeu habituel
  });
});
