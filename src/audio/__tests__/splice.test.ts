import { describe, expect, it } from "vitest";
import { entryPoint, fades, heardEnd, heardStart, localLevel, loudest, phaseShift, slurDip, type Spot } from "../splice";

const RATE = 44100;
const sine = (hz: number, phase: number) => Float32Array.from({ length: RATE }, (_, i) => Math.sin(2 * Math.PI * hz * (i / RATE) + phase));
const spot = (x: Float32Array, at: number, hz: number): Spot => ({ channels: [x], rate: RATE, at, hz });

describe("raccord en phase", () => {
  it("trouve le décalage qui remet les deux sons en phase", () => {
    for (const phase of [-2, -0.7, 0.4, 1.9]) {
      const a = sine(440, 0);
      const b = sine(440, phase);
      const { shift, match } = phaseShift(spot(a, 0.4, 440), spot(b, 0.5, 440));
      expect(match).toBeGreaterThan(0.99);
      expect(Math.sin(2 * Math.PI * 440 * (0.5 + shift) + phase)).toBeCloseTo(Math.sin(2 * Math.PI * 440 * 0.4), 1);
      expect(Math.abs(shift)).toBeLessThanOrEqual(1 / 880 + 1e-6);
    }
  });
  it("ne prétend pas mettre en phase un son et un silence", () => {
    expect(phaseShift(spot(sine(440, 0), 0.4, 440), spot(new Float32Array(RATE), 0.4, 440)).match).toBe(0);
  });
  it("fondus : somme des gains constante en phase, somme des puissances sinon", () => {
    const [same, other] = [fades(1), fades(0)];
    for (let i = 0; i < 33; i++) {
      expect(same.in[i] + same.out[i]).toBeCloseTo(1);
      expect(other.in[i] ** 2 + other.out[i] ** 2).toBeCloseTo(1);
    }
  });
});

describe("entrée dans une prise", () => {
  const held = { from: 0.5, to: 4, vib: [0.7, 0.9, 1.1, 1.3, 1.5, 1.7, 1.9, 2.1] };
  it("reste dans le son tenu et garde la place de la note", () => {
    for (let clock = 0; clock < 20; clock += 0.37) {
      const at = entryPoint(held, 1, clock);
      expect(at).toBeGreaterThanOrEqual(0.5);
      expect(at).toBeLessThanOrEqual(3);
    }
  });
  it("ne reprend pas chaque fois au même endroit", () => {
    expect(new Set([1, 2, 3, 4, 5].map((t) => entryPoint(held, 1, t).toFixed(2))).size).toBe(5);
  });
  it("poursuit le vibrato : le prochain sommet tombe au même moment", () => {
    const at = entryPoint(held, 1, 1.2, 0.08);
    expect(held.vib.some((p) => Math.abs(p - at - 0.08) < 1e-9)).toBe(true);
  });
  it("prise trop courte : on entre au début du son établi", () => {
    expect(entryPoint({ from: 0.5, to: 1 }, 3, 7)).toBe(0.5);
  });
});

it("volume local", () => {
  const levels = Float32Array.from({ length: 100 }, (_, i) => (i < 50 ? 1 : 2));
  expect(localLevel(levels, 0.01, 0.2)).toBeCloseTo(1);
  expect(localLevel(levels, 0.01, 0.8)).toBeCloseTo(2);
});

describe("départ et fin entendus d'une note tenue", () => {
  const STEP = 0.01;
  /** Volume qui monte en ligne droite de `a` à `b`, reste à 1, puis redescend de `c` à `d`. */
  const shape = (a: number, b: number, c: number, d: number) =>
    Float32Array.from({ length: 200 }, (_, i) => {
      const t = (i + 0.5) * STEP;
      return Math.max(0, Math.min(1, (t - a) / (b - a), (d - t) / (d - c)));
    });
  it("place le départ à la moitié du volume réellement joué, pas du volume moyen de la prise", () => {
    const levels = shape(0.1, 0.2, 1, 1.2);
    expect(heardStart(levels, STEP, 0.17, 1)).toBeCloseTo(0.15, 2);
    expect(heardStart(levels, STEP, 0.15, 0.6)).toBeCloseTo(0.13, 2);
  });
  it("garde le repère de la prise quand le son n'atteint jamais la référence", () => {
    expect(heardStart(new Float32Array(200), STEP, 0.15, 1)).toBe(0.15);
  });
  it("place la fin à la moitié du volume d'entrée, ou du plus fort de la note", () => {
    const levels = shape(0.1, 0.2, 1, 1.2);
    expect(heardEnd(levels, STEP, 0.7, 1.14, 0.2)).toBeCloseTo(1.1, 1);
    expect(heardEnd(levels, STEP, 0.7, 1.1, 0.2, 1.6)).toBeLessThan(heardEnd(levels, STEP, 0.7, 1.1, 0.2));
  });
  it("trouve le plus fort moment d'un passage", () => {
    const levels = shape(0.1, 0.2, 1, 1.2);
    expect(loudest(levels, STEP, 0.1, 0.4)).toBeCloseTo(1);
    expect(loudest(levels, STEP, 0.1, 0.15)).toBeLessThan(0.55);
  });
});

describe("creux d'une liaison", () => {
  it("se marque avec l'intervalle, moins dans un trait rapide, sans jamais couper le son", () => {
    expect(slurDip(2, 0.5)).toBeGreaterThan(slurDip(7, 0.5));
    expect(slurDip(-7, 0.5)).toBe(slurDip(7, 0.5));
    expect(slurDip(2, 0.1)).toBeGreaterThan(slurDip(2, 0.5));
    expect(slurDip(12, 1)).toBeGreaterThan(0.35);
  });
});
