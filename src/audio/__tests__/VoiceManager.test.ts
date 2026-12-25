import { describe, expect, it } from "vitest";
import { VoiceManager } from "../VoiceManager";

const make = (log: number[]) => (start: number, end: number) => ({ start, end, release: (at: number) => void log.push(at) });

describe("voix", () => {
  it("ne coupe aucune note programmée à l'avance quand elles ne sonnent pas ensemble", () => {
    const cut: number[] = [];
    const voice = make(cut);
    const m = new VoiceManager(8);
    for (let i = 0; i < 200; i++) m.add(voice(i * 0.05, i * 0.05 + 0.2), 0);
    expect(cut).toEqual([]);
  });

  it("éteint la plus ancienne quand trop de notes sonnent ensemble, au moment où elles se chevauchent", () => {
    const cut: number[] = [];
    const voice = make(cut);
    const m = new VoiceManager(3);
    for (let i = 0; i < 4; i++) m.add(voice(1 + i * 0.1, 9), 0);
    expect(cut).toHaveLength(1);
    expect(cut[0]).toBeCloseTo(1.3);
    expect(m.count).toBe(3);
  });
});
