import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { midiToFreq } from "../../lib/notes";
import { readPhilharmoniaZip } from "../philharmonia";
import { analyseSound, spectrogram, timbreDistance } from "../qualityAnalyzer";
import { evenSpan, measureTake } from "../takeAnalysis";
import { type Voice, VoiceManager } from "../VoiceManager";

const RATE = 44100;
/** Son de test : 0,1 s de silence, attaque, tenue, extinction ; harmoniques et bruit connus. */
function tone(midi: number, { cents = 0, harmonics = [1, 0.5, 0.1], noise = 0, attack = 0.05, seconds = 1 } = {}): Float32Array {
  const f = midiToFreq(midi) * Math.pow(2, cents / 1200);
  const x = new Float32Array(Math.round((seconds + 0.3) * RATE));
  let seed = 1;
  for (let i = 0; i < seconds * RATE; i++) {
    const t = i / RATE;
    const env = Math.min(1, t / attack) * Math.min(1, (seconds - t) / 0.1);
    seed = (seed * 16807) % 2147483647;
    let v = noise * ((seed / 2147483647) * 2 - 1);
    harmonics.forEach((a, h) => (v += a * Math.sin(2 * Math.PI * f * (h + 1) * t)));
    x[i + Math.round(0.1 * RATE)] = 0.3 * env * v;
  }
  return x;
}

describe("mesure d'une prise", () => {
  it("trouve début, établissement, fin et justesse", () => {
    const m = measureTake(tone(72, { cents: 23 }), RATE, 72)!;
    expect(m.onset).toBeCloseTo(0.1, 1);
    expect(m.ready).toBeLessThan(0.05);
    expect(m.end).toBeCloseTo(0.95, 1);
    expect(Math.abs(m.cents - 23)).toBeLessThanOrEqual(2);
  });
  it("refuse un silence", () => expect(measureTake(new Float32Array(RATE), RATE, 72)).toBeNull());
});

describe("analyse acoustique", () => {
  const q = analyseSound(tone(69), RATE, 69)!;
  it("mesure fondamentale et harmoniques", () => {
    expect(q.f0).toBeCloseTo(440, 0);
    expect(q.harmonics[0]).toBeCloseTo(-6, 0);
    expect(q.harmonics[1]).toBeCloseTo(-20, 0);
    expect(q.clippedPercent).toBe(0);
  });
  it("mesure attaque et souffle", () => {
    expect(analyseSound(tone(69, { attack: 0.2 }), RATE, 69)!.attackMs).toBeGreaterThan(q.attackMs + 60);
    expect(analyseSound(tone(69, { noise: 0.3 }), RATE, 69)!.breathDb).toBeGreaterThan(q.breathDb + 10);
  });
  it("distingue deux timbres, pas deux volumes", () => {
    const quiet = analyseSound(tone(69).map((v) => v / 4), RATE, 69)!;
    expect(timbreDistance(q, quiet)).toBeLessThan(0.1);
    expect(timbreDistance(q, analyseSound(tone(69, { harmonics: [1, 0.05, 0.1] }), RATE, 69)!)).toBeCloseTo(20 / 7, 0);
  });
  it("spectrogramme : la raie la plus forte est la fondamentale", () => {
    const col = spectrogram(tone(84), RATE, 9, 100)[4];
    expect(col.indexOf(Math.max(...col))).toBe(Math.floor(midiToFreq(84) / 100));
  });
});

describe("gestionnaire de voix", () => {
  it("éteint la plus ancienne au-delà de la limite", () => {
    const m = new VoiceManager(2);
    const released: number[] = [];
    const voice = (start: number): Voice => ({ start, end: 9, release: () => released.push(start) });
    const first = voice(1);
    m.add(first, 0);
    m.add(voice(2), 0);
    m.add(voice(3), 0);
    expect(released).toEqual([1]);
    expect(m.count).toBe(2);
    m.releaseAll(0, 0.05);
    expect(released).toEqual([1, 2, 3]);
    expect(m.count).toBe(0);
  });
});

describe("zip Philharmonia", () => {
  const flute = async () => {
    const z = new JSZip();
    z.file("flute/flute_C5_1_forte_normal.mp3", "son");
    z.file("flute/flute_C5_phrase_mezzo-forte_legato.mp3", "phrase");
    return z.generateAsync({ type: "uint8array" });
  };
  it("lit flute.zip, ou flute.zip dans all-samples.zip (stocké ou compressé)", async () => {
    const inner = await flute();
    const files = [new Blob([inner as BlobPart])];
    for (const compression of ["STORE", "DEFLATE"] as const) {
      const outer = new JSZip();
      outer.file("all-samples/oboe.zip", "x");
      outer.file("all-samples/flute.zip", inner);
      files.push(new Blob([(await outer.generateAsync({ type: "uint8array", compression })) as BlobPart]));
    }
    for (const f of files) expect([...(await readPhilharmoniaZip(f)).keys()]).toEqual(["flute_C5_1_forte_normal.mp3"]);
  });
  it("refuse un autre fichier", async () => {
    await expect(readPhilharmoniaZip(new Blob(["pas un zip"]))).rejects.toThrow("zip");
  });
});

describe("passage régulier d'une prise détachée", () => {
  it("évite l'attaque et la partie qui faiblit", () => {
    const levels = Float32Array.from([0.1, 0.5, 1, 0.95, 1, 0.9, 0.6, 0.4, 0.2, 0.1]);
    const [from, to] = evenSpan(levels, 0.01, 0, 0.1)!;
    expect(from).toBeCloseTo(0.02);
    expect(to).toBeCloseTo(0.06);
  });
  it("rien à répéter dans une prise trop courte", () => {
    expect(evenSpan(new Float32Array(3), 0.01, 0.05, 0.06)).toBeUndefined();
  });
});
