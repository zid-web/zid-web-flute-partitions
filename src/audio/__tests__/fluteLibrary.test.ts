import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { referenceRow } from "../comparison";
import { bankSummary, brightnessTilt, chooseTake, coverage, equivalentTakes, MAX_SHIFT, type NoteRequest, playbackRate, takeCost, tiltLoudness, type VscoRow, vscoTakes } from "../fluteLibrary";
import { soundingFor, takesForPiece } from "../MultisampledFlute";
import { parsePhilharmoniaName } from "../philharmonia";

const dir = "public/samples/flute-vsco/";
const rows = JSON.parse(readFileSync(`${dir}library.json`, "utf8")) as VscoRow[];
const takes = vscoTakes(rows);
const note = (n: Partial<NoteRequest> = {}): NoteRequest => ({ midi: 72, sounding: 1, velocity: 86, staccato: false, slurredIn: false, ...n });

describe("banque VSCO livrée", () => {
  it("chaque prise annoncée est un vrai fichier FLAC", () => {
    expect(rows).toHaveLength(94);
    for (const r of rows) {
      expect(existsSync(dir + r.file), r.file).toBe(true);
      expect(statSync(dir + r.file).size).toBe(r.bytes);
      expect(readFileSync(dir + r.file).subarray(0, 4).toString()).toBe("fLaC");
    }
  });

  it("couvre toute la tessiture, à 2 demi-tons près au plus, pour toutes les demandes", () => {
    for (let midi = 59; midi <= 98; midi++)
      for (const velocity of [40, 56, 70, 86, 104, 120])
        for (const sounding of [0.08, 0.25, 0.6, 1.2, 4, 12])
          for (const slurredIn of [false, true])
            for (const staccato of [false, true]) {
              const t = chooseTake(takes, note({ midi, velocity, sounding, slurredIn, staccato }));
              expect(t, `${midi} ${velocity} ${sounding}`).toBeDefined();
              expect(Math.abs(t!.midi - midi)).toBeLessThanOrEqual(MAX_SHIFT);
            }
  });
});

describe("choix de la prise", () => {
  it("joue des prises différentes selon la nuance, pas seulement un autre volume", () => {
    for (const midi of [60, 69, 72, 84]) {
      const p = chooseTake(takes, note({ midi, velocity: 56 }))!;
      const f = chooseTake(takes, note({ midi, velocity: 104 }))!;
      expect(p.id).not.toBe(f.id);
      expect(p.velocity).toBeLessThan(f.velocity);
    }
  });

  it("prend une prise détachée pour une note brève, avec deux prises en alternance", () => {
    const n = note({ sounding: 0.2, staccato: true });
    const list = equivalentTakes(takes, n);
    expect(list[0].kind).toBe("detachee");
    expect(list).toHaveLength(2);
    expect(chooseTake(takes, n, 0)!.id).not.toBe(chooseTake(takes, n, 1)!.id);
  });

  it("n'utilise jamais une prise détachée pour une entrée liée ou une note tenue", () => {
    expect(chooseTake(takes, note({ sounding: 0.2, slurredIn: true }))!.kind).not.toBe("detachee");
    expect(chooseTake(takes, note({ sounding: 2 }))!.kind).not.toBe("detachee");
  });

  it("prend le vibrato enregistré pour une note longue mf", () => {
    expect(chooseTake(takes, note({ sounding: 2.5 }))!.kind).toBe("vibrato");
  });

  it("refuse une transposition de plus de 2 demi-tons", () => {
    const t = takes.find((x) => x.midi === 72)!;
    expect(takeCost(t, note({ midi: 75 }))).toBe(Infinity);
  });

  it("corrige la justesse de la prise", () => {
    expect(playbackRate({ ...takes[0], midi: 72, cents: 100 }, 72)).toBeCloseTo(Math.pow(2, -1 / 12));
  });
});

describe("prises d'un morceau", () => {
  it("ne demande que celles qui servent", () => {
    const melody = [72, 74, 76, 77].map((midi) => ({ midi, seconds: 0.5, velocity: 0.68, slurred: true }));
    const needed = takesForPiece(takes, melody);
    expect(needed.length).toBeGreaterThan(0);
    expect(needed.length).toBeLessThan(12);
  });

  it("durée sonnante : articulation écrite, sinon enchaînement", () => {
    expect(soundingFor(1, 0.5, false)).toBe(0.5);
    expect(soundingFor(1, undefined, true)).toBe(1);
  });
});

describe("noms Philharmonia", () => {
  it("lit hauteur, nuance et durée", () => {
    expect(parsePhilharmoniaName("flute/flute_As4_05_mezzo-forte_normal.mp3")).toMatchObject({ midi: 70, dynamic: "mf", kind: "vibrato", bank: "philharmonia" });
    expect(parsePhilharmoniaName("flute_As4_1_piano_normal.mp3")).toMatchObject({ kind: "tenue" });
    expect(parsePhilharmoniaName("flute_C4_025_pianissimo_normal.mp3")).toMatchObject({ midi: 60, dynamic: "pp", kind: "detachee" });
  });

  it("écarte phrases, effets, autres instruments et fichiers cachés", () => {
    for (const n of ["flute_C4_phrase_mezzo-forte_legato.mp3", "flute_C4_long_mezzo-forte_minor-trill.mp3", "oboe_C4_1_forte_normal.mp3", "__MACOSX/flute_C4_1_forte_normal.mp3"])
      expect(parsePhilharmoniaName(n)).toBeNull();
  });

  it("préfère la prise exacte de l'utilisateur à une prise transposée", () => {
    const mine = parsePhilharmoniaName("flute_D5_1_piano_normal.mp3")!;
    expect(chooseTake([...takes, mine], note({ midi: 74, sounding: 0.7, velocity: 56 }))).toBe(mine);
  });
});

describe("une seule flûte par morceau", () => {
  const phil = parsePhilharmoniaName("flute_C5_1_mezzo-forte_normal.mp3")!;
  it("n'alterne jamais entre deux banques, même pour la même note", () => {
    const list = equivalentTakes([...takes, phil, { ...phil, id: "autre" }], note({ midi: 72, sounding: 0.7, velocity: 88 }));
    expect(new Set(list.map((t) => t.bank)).size).toBe(1);
  });
});

describe("continuité", () => {
  it("reste dans le même jeu d'une note liée à l'autre", () => {
    const straight = takes.find((t) => t.midi === 72 && t.kind === "tenue" && t.dynamic === "p")!;
    const after = chooseTake(takes, note({ midi: 74, sounding: 0.9, velocity: 70, slurredIn: true, previous: straight }))!;
    expect(after.kind).toBe("tenue");
  });
  it("un trait rapide ne prend pas de prise vibrée", () => {
    for (let midi = 59; midi <= 98; midi++) expect(chooseTake(takes, note({ midi, sounding: 0.2, velocity: 88, slurredIn: true }))!.kind).toBe("tenue");
  });
});

describe("nuances et transposition", () => {
  const p = takes.find((t) => t.midi === 72 && t.kind === "tenue" && t.dynamic === "p")!;
  it("laisse intacte une nuance enregistrée, éclaircit une nuance simulée", () => {
    expect(brightnessTilt(p, 72, p.velocity)).toEqual({ dynamic: 0, pitch: 0 });
    expect(brightnessTilt(p, 72, 74).dynamic).toBeGreaterThan(0);
    expect(brightnessTilt(p, 73, p.velocity).pitch).toBeLessThan(0);
  });
  it("compense le volume que l'éclaircissement ajoute", () => {
    expect(tiltLoudness([1, 0.5, 0.2], 0)).toBeCloseTo(0);
    expect(tiltLoudness([1, 0, 0], 6)).toBeLessThan(1.5);
    // tout au-dessus du coude : presque tout le gain ; au coude : la moitié
    expect(tiltLoudness([0, 1], 6)).toBeCloseTo(3, 1);
    expect(tiltLoudness([0, 0, 0, 0, 0, 0, 0, 0, 0, 1], 6)).toBeCloseTo(6, 1);
  });
});

describe("couverture", () => {
  const map = coverage(takes);
  it("toute la tessiture est jouable, à 2 demi-tons près, dans tous les jeux et nuances", () => {
    expect(map).toHaveLength(40);
    for (const row of map) for (const c of row.cells) expect(c.take && Math.abs(c.shift) <= 2, `${row.midi} ${c.style} ${c.dynamic}`).toBe(true);
  });
  it("annonce le mezzo-piano tenu comme simulé : il n'a pas été enregistré", () => {
    for (const row of map) expect(row.cells.find((c) => c.style === "tenue" && c.dynamic === "mp")!.simulated).toBe(true);
  });
  it("dit où une prise tenue remplace une détachée : partout sous Sol4, environ une fois sur quatre au-dessus (une prise qui faiblit déjà n'est pas étirée)", () => {
    const short = map.flatMap((r) => r.cells.filter((c) => c.style === "détachée").map((c) => ({ midi: r.midi, ...c })));
    expect(short.filter((c) => c.midi < 67).every((c) => c.replaced)).toBe(true);
    const above = short.filter((c) => c.midi >= 67);
    expect(above.filter((c) => c.replaced).length / above.length).toBeLessThan(0.28);
    expect(map.flatMap((r) => r.cells).every((c) => !c.replaced || c.style === "détachée")).toBe(true);
  });
  it("résume la banque livrée", () => {
    const s = bankSummary(takes);
    expect(s.missing).toEqual([]);
    expect(s.recorded.length + s.transposed.length).toBe(40);
    expect(s.heldDynamics).toEqual(["p", "mf", "f"]);
  });
});

describe("enregistrement C de la comparaison", () => {
  it("prend une prise que le moteur ne joue pas, quand elle existe", () => {
    const held = referenceRow(rows, { midi: 72, velocity: 88 / 127, detached: false })!;
    expect(held.independent).toBe(true);
    expect(takes.some((t) => t.id === held.row.file)).toBe(false);
    expect(referenceRow(rows, { midi: 64, velocity: 0.68, detached: true })).toBeNull();
  });
});
