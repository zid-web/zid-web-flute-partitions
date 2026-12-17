// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { fromAudiveris, repairOmrKeys } from "../omrKeys";

const note = (step: string, octave: number, extra = "") =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>1</duration>${extra}</note>`;
const sharp = (step: string, octave: number) =>
  `<note><pitch><step>${step}</step><alter>1</alter><octave>${octave}</octave></pitch><duration>1</duration></note>`;
const key = (f: number) => `<attributes><key><fifths>${f}</fifths></key></attributes>`;
const doubleBar = `<barline location="right"><bar-style>light-light</bar-style></barline>`;

const score = (measures: string[]) =>
  new DOMParser().parseFromString(
    `<score-partwise><identification><encoding><software>Audiveris 5.11.0</software></encoding></identification>
<part id="P1">${measures.map((m, i) => `<measure number="${i + 1}">${m}</measure>`).join("")}</part></score-partwise>`,
    "application/xml",
  );
const pitches = (doc: Document) =>
  Array.from(doc.getElementsByTagName("pitch")).map((p) => {
    const a = Number(p.querySelector("alter")?.textContent ?? 0);
    return `${p.querySelector("step")?.textContent}${a > 0 ? "#" : a < 0 ? "b" : ""}${p.querySelector("octave")?.textContent}`;
  });
const fifths = (doc: Document) => Array.from(doc.getElementsByTagName("fifths")).map((f) => f.textContent);

describe("armures oubliées par Audiveris", () => {
  it("reconnaît un fichier d'Audiveris", () => {
    expect(fromAudiveris(score([note("C", 5)]))).toBe(true);
  });

  it("Gariboldi n° 11 : sol majeur partout, les fa redeviennent fa ♯ (sauf bécarre écrit)", () => {
    const doc = score([
      // 1er système : armure non lue
      `<attributes><divisions>1</divisions></attributes>${note("F", 5)}${note("G", 5)}`,
      // 2ᵉ système : un dièse lu
      `${key(1)}${sharp("F", 4)}${note("G", 4)}`,
      // 3ᵉ système : armure de nouveau oubliée ; bécarre écrit, valable pour la mesure
      `${key(0)}${note("F", 5)}${note("F", 4, "<accidental>natural</accidental>")}${note("F", 4)}`,
      // note liée par-dessus la barre : même altération que la note de départ
      `${note("F", 5, '<tie type="start"/>')}`,
      `${note("F", 5, '<tie type="stop"/>')}${note("C", 5)}`,
    ]);
    expect(repairOmrKeys(doc.querySelector("part")!)).toBe(4);
    expect(pitches(doc)).toEqual(["F#5", "G5", "F#4", "G4", "F#5", "F4", "F4", "F#5", "F#5", "C5"]);
    expect(fifths(doc)).toEqual(["1", "1", "1"]);
    // l'armure ajoutée suit l'ordre MusicXML (après divisions)
    expect(doc.querySelector("measure attributes")!.children[1].localName).toBe("key");
  });

  it("un vrai changement d'armure (après une double barre) est gardé", () => {
    const doc = score([`${key(1)}${sharp("F", 5)}${doubleBar}`, `${key(0)}${note("F", 5)}`]);
    expect(repairOmrKeys(doc.querySelector("part")!)).toBe(0);
    expect(pitches(doc)).toEqual(["F#5", "F5"]);
  });

  it("armure lue en partie (1 ou 3 bémols au lieu de 4, Bare Necessities) : la plus complète", () => {
    const flat = (step: string, octave: number) =>
      `<note><pitch><step>${step}</step><alter>-1</alter><octave>${octave}</octave></pitch><duration>1</duration></note>`;
    const doc = score([`${key(-4)}${flat("D", 5)}`, `${key(-1)}${note("D", 5)}${flat("B", 4)}`, `${key(-3)}${note("D", 5)}`]);
    expect(repairOmrKeys(doc.querySelector("part")!)).toBe(2);
    expect(pitches(doc)).toEqual(["Db5", "Db5", "Bb4", "Db5"]);
    expect(fifths(doc)).toEqual(["-4", "-4", "-4"]);
  });

  it("dièses et bémols mêlés : rien n'est deviné", () => {
    const doc = score([`${key(1)}${sharp("F", 5)}`, `${key(-2)}${note("C", 5)}`, `${key(0)}${note("C", 5)}`]);
    expect(repairOmrKeys(doc.querySelector("part")!)).toBe(0);
  });

  it("partition sans armure : inchangée", () => {
    const doc = score([note("F", 5), `${key(0)}${note("F", 4)}`]);
    expect(repairOmrKeys(doc.querySelector("part")!)).toBe(0);
  });
});
