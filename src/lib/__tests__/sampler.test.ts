// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { melodyNotes } from "../accompaniment";
import { dynamicDb, dynamicGain, limitedDb } from "../synth";
import { decodeTake, encodeTake, missingNotes, TARGET_NOTES, upgradeTake } from "../myFlute";
import { chooseSource, describeNote, dynamicFor, DYNAMIC_THRESHOLDS, loopPoints, pickLayer, pickSample, peakOf, roundRobinKey, softClipCurve, sampleGain, sustainEnd, transposeCutoff } from "../sampler";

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

// AMÉLIORATION #4 — nuances et prises
describe("plusieurs nuances et prises par note", () => {
  it("partition d'Audiveris : chaque nuance écrite tombe loin des seuils, dans la bonne prise", () => {
    // Audiveris écrit la nuance ET <sound dynamics> (valeurs relevées dans son code : DynamicsInter)
    const audiveris: [string, number, string][] = [
      ["ppp", 34, "p"], ["pp", 45, "p"], ["p", 56, "p"], ["mp", 67, "mf"], ["mf", 89, "mf"],
      ["f", 100, "f"], ["ff", 122, "f"], ["fff", 144, "f"],
    ];
    const measure = (mark: string, sound: number, n: number, withMark: boolean) => `<measure number="${n}">
      ${n === 1 ? "<attributes><divisions>1</divisions></attributes>" : ""}
      <direction><direction-type>${withMark ? `<dynamics><${mark}/></dynamics>` : "<words>.</words>"}</direction-type><sound dynamics="${sound}"/></direction>
      <note><pitch><step>A</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure>`;
    for (const withMark of [true, false]) {
      const xml = `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>Flûte</part-name></score-part></part-list>
        <part id="P1">${audiveris.map(([m, s], i) => measure(m, s, i + 1, withMark)).join("")}</part></score-partwise>`;
      const notes = melodyNotes(xml);
      expect(notes.map((n) => dynamicFor(n.velocity))).toEqual(audiveris.map(([, , d]) => d));
      for (const n of notes) {
        const v = n.velocity * 127;
        expect(Math.abs(v - DYNAMIC_THRESHOLDS.p)).toBeGreaterThan(2);
        expect(Math.abs(v - DYNAMIC_THRESHOLDS.mf)).toBeGreaterThan(2);
      }
    }
  });

  it("écrêtage doux en sortie : inchangé jusqu'à 0,8, jamais au-delà de 1", () => {
    const c = softClipCurve();
    const at = (x: number) => c[Math.round(((x + 1) / 2) * (c.length - 1))];
    expect(at(0.5)).toBeCloseTo(0.5, 3);
    expect(at(-0.8)).toBeCloseTo(-0.8, 3);
    expect(at(1)).toBeLessThan(1);
    expect(at(1)).toBeGreaterThan(0.9);
    for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1]);
  });

  it("volume : 0,35 dB par pas de vélocité autour de mf, plafonné à ±18 dB", () => {
    expect(dynamicDb(86 / 127)).toBeCloseTo(0, 6);
    expect(dynamicGain(86 / 127)).toBeCloseTo(1, 6);
    expect(dynamicDb(0.8) - dynamicDb(0.47)).toBeCloseTo(14.7, 1); // f − p
    // limiteur doux par note : p → f intact, ff et fff ramenés
    const db = (v: number) => 20 * Math.log10(dynamicGain(v));
    expect(db(0.8) - db(0.47)).toBeCloseTo(14.7, 1);
    expect(db(1)).toBeLessThan(9);
    expect(db(1)).toBeGreaterThan(db(0.9));
    expect(limitedDb(-10)).toBe(-10);
    expect(dynamicDb(0)).toBe(-18);
    expect(dynamicDb(2)).toBe(18);
  });

  it("nuance d'après la force (MIDI < 66 → p, < 94 → mf, sinon f) ; accent → f", () => {
    expect(dynamicFor(0.4)).toBe("p"); // ≈ 51
    expect(dynamicFor(0.68)).toBe("mf"); // ≈ 86
    expect(dynamicFor(0.85)).toBe("f"); // ≈ 108
    expect(dynamicFor(0.4, true)).toBe("f");
    expect(dynamicFor()).toBe("mf");
  });

  it("alterne les prises d'une même nuance (round-robin)", () => {
    const layers = [
      { dynamic: "mf" as const, slot: 2, name: "mf2" },
      { dynamic: "mf" as const, slot: 1, name: "mf1" },
      { dynamic: "f" as const, slot: 1, name: "f1" },
    ];
    expect([0, 1, 2, 3].map((turn) => pickLayer(layers, "mf", turn)?.name)).toEqual(["mf1", "mf2", "mf1", "mf2"]);
    expect([0, 1].map((turn) => pickLayer(layers, "f", turn)?.name)).toEqual(["f1", "f1"]);
  });

  it("nuance absente : la plus proche (p → mf → f, f → mf → p)", () => {
    const onlyMf = [{ dynamic: "mf" as const, slot: 1 }];
    expect(pickLayer(onlyMf, "p", 0)).toBe(onlyMf[0]);
    expect(pickLayer(onlyMf, "f", 0)).toBe(onlyMf[0]);
    const pf = [{ dynamic: "p" as const, slot: 1 }, { dynamic: "f" as const, slot: 1 }];
    expect(pickLayer(pf, "mf", 0)?.dynamic).toBe("f");
    expect(pickLayer([], "mf", 0)).toBeUndefined();
  });
});

describe("alternance des prises par note jouée", () => {
  it("Do4 et Ré4 (même enregistrement) alternent chacun leurs prises", () => {
    const layers = [{ dynamic: "mf" as const, slot: 1, name: "1" }, { dynamic: "mf" as const, slot: 2, name: "2" }];
    const turns = new Map<string, number>();
    const play = (midi: number) => {
      const key = roundRobinKey(midi, "mf");
      const turn = turns.get(key) ?? 0;
      turns.set(key, turn + 1);
      return pickLayer(layers, "mf", turn)?.name;
    };
    const melody = [60, 62, 60, 62, 60, 62].map(play);
    expect(melody.filter((_, i) => i % 2 === 0)).toEqual(["1", "2", "1"]); // Do4
    expect(melody.filter((_, i) => i % 2 === 1)).toEqual(["1", "2", "1"]); // Ré4
    expect(roundRobinKey(60, "p")).not.toBe(roundRobinKey(60, "f"));
  });
});

describe("stockage des prises (version 2) et sauvegarde v3", () => {
  const pcm = new Float32Array(480).map((_, i) => 0.3 * Math.sin(i / 7));

  it("une ancienne prise devient « mf, prise 1 »", () => {
    expect(upgradeTake({ midi: 69, sampleRate: 48000, pcm, cents: 2, recordedAt: 1 })).toMatchObject({ id: "69-mf-1", dynamic: "mf", slot: 1 });
    expect(upgradeTake({ midi: 69, dynamic: "p", slot: 2, sampleRate: 48000, pcm, cents: 2, recordedAt: 1 }).id).toBe("69-p-2");
  });

  it("garde nuance et prise dans la sauvegarde ; sauvegarde v2 → mf / 1 ; valeurs abîmées refusées", () => {
    const back = decodeTake(JSON.parse(JSON.stringify(encodeTake({ midi: 72, dynamic: "f", slot: 2, sampleRate: 44100, pcm, cents: 0, recordedAt: 5 }))));
    expect(back).toMatchObject({ midi: 72, dynamic: "f", slot: 2 });
    const v2 = encodeTake({ midi: 72, sampleRate: 44100, pcm, cents: 0, recordedAt: 5 });
    delete v2.dynamic;
    delete v2.slot;
    expect(decodeTake(v2)).toMatchObject({ dynamic: "mf", slot: 1 });
    expect(decodeTake({ ...v2, dynamic: "ff" })).toBeNull();
    expect(decodeTake({ ...v2, slot: 3 })).toBeNull();
  });
});

// AMÉLIORATION #5 — boucle du son tenu
describe("boucle du son tenu", () => {
  const rate = 44100;
  const tone = (seconds: number, f = 437) =>
    Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.sin((2 * Math.PI * f * i) / rate));

  it("enregistrement de plus de 2 s : 1,2 → ~1,9 s, raccord au même endroit de l'onde", () => {
    const loop = loopPoints(tone(4), rate)!;
    expect(loop.start).toBe(1.2);
    expect(Math.abs(loop.end - 1.9)).toBeLessThanOrEqual(0.05 + 1e-9);
    const periods = (loop.end - loop.start) * 437;
    expect(Math.abs(periods - Math.round(periods))).toBeLessThan(0.02); // même phase
  });

  it("2 s ou moins, ou son éteint avant la fin de boucle : pas de boucle", () => {
    expect(loopPoints(tone(2), rate)).toBeNull();
    expect(loopPoints(tone(4), rate, 1.5)).toBeNull();
  });
});

// AMÉLIORATION #8 — mode diagnostic
describe("diagnostic du son", () => {
  it("pic de la prise ou de la référence, gain d'égalisation, bruit de fond et saturation", () => {
    const base = { at: 0, now: 0, midi: 69, mine: true, sample: 69, ratio: 1, velocity: 86, duration: 1, loop: false, synthVibrato: false, missing: false };
    expect(describeNote({ ...base, peak: peakOf([0.1, -0.24, 0.2]), gainDb: 12.3, noiseDb: -52 })).toContain("· pic 0,24 · égalisée +12,3 dB · bruit -52 dB");
    expect(describeNote({ ...base, noiseDb: -35 })).toContain("bruit -35 dB ⚠️");
    expect(describeNote({ ...base, mine: false, peak: 0.44 })).toContain("référence La4 · sans transposition");
    expect(describeNote({ ...base, mine: false, peak: 0.44 })).toContain("· pic 0,44");
    expect(describeNote({ ...base, clipped: true })).toContain("· saturé au micro ⚠️");
    expect(describeNote(base)).not.toContain("saturé");
  });

  it("décrit l'enregistrement utilisé, la transposition, la vélocité, la durée et la boucle", () => {
    const text = describeNote({
      at: 0, now: 0, midi: 71, mine: true, sample: 69, dynamic: "p", slot: 2, ratio: Math.pow(2, 2 / 12),
      velocity: 51, duration: 1.5, loop: true, synthVibrato: true, missing: false,
    });
    expect(text).toContain("Ma flûte");
    expect(text).toContain("p prise 2");
    expect(text).toContain("+2.0 ½ ton");
    expect(text).toContain("vélocité 51");
    expect(text).toContain("1.50 s");
    expect(text).toContain("boucle oui");
    expect(text).toContain("vibrato de synthèse");
    const ref = describeNote({ at: 0, now: 0, midi: 76, mine: false, sample: 76, ratio: 1, velocity: 86, duration: 0.3, loop: false, synthVibrato: false, missing: true });
    expect(ref).toContain("référence");
    expect(ref).toContain("sans transposition");
    expect(ref).toContain("⚠️");
  });
});
