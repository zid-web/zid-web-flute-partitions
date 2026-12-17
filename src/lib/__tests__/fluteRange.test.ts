// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { trebleClefOnly } from "../fluteRange";
import { prepareImport } from "../import";

const note = (step: string, octave: number, extra = "") =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>1</duration>${extra}</note>`;

// Gariboldi op. 132 n° 11 (sol majeur) : Audiveris lit la clé de sol du 3ᵉ système comme une clé
// de fa, tout le système descend d'une octave et une sixte (Fa♯4 Sol4 La4 → La2 Si2 Do3).
const XML = `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list>
<part id="P1">
<measure number="1"><attributes><divisions>1</divisions><key><fifths>1</fifths></key><clef><sign>G</sign><line>2</line></clef></attributes>
${note("B", 4)}${note("G", 4)}${note("D", 4)}${note("G", 4)}</measure>
<measure number="2"><attributes><clef><sign>F</sign><line>4</line></clef></attributes>
${note("A", 2)}${note("B", 2)}${note("C", 3)}${note("A", 2, "<accidental>natural</accidental>")}${note("A", 2)}</measure>
<measure number="3">${note("A", 2)}${note("D", 3)}${note("G", 2)}${note("G", 2)}</measure>
<measure number="4"><attributes><clef><sign>G</sign><line>2</line></clef></attributes>
${note("F", 4)}${note("G", 4)}${note("A", 4)}${note("B", 4)}</measure>
</part></score-partwise>`;

const pitches = (part: Element) =>
  Array.from(part.getElementsByTagName("pitch")).map((p) => {
    const alter = Number(p.querySelector("alter")?.textContent ?? 0);
    return `${p.querySelector("step")?.textContent}${alter > 0 ? "#" : alter < 0 ? "b" : ""}${p.querySelector("octave")?.textContent}`;
  });

describe("clé de fa impossible à la flûte (erreur de reconnaissance)", () => {
  it("remet la clé de sol et les vraies hauteurs, altérations recalculées", () => {
    const doc = new DOMParser().parseFromString(XML, "application/xml");
    const part = doc.querySelector("part")!;
    expect(trebleClefOnly(part)).toBe(9);
    expect(pitches(part)).toEqual([
      "B4", "G4", "D4", "G4",
      // armure de sol : Fa♯ ; bécarre écrit, puis valable jusqu'à la fin de la mesure
      "F#4", "G4", "A4", "F4", "F4",
      // mesure suivante : l'armure revient
      "F#4", "B4", "E4", "E4",
      // clé de sol : inchangé
      "F4", "G4", "A4", "B4",
    ]);
    expect(Array.from(part.getElementsByTagName("sign")).map((s) => s.textContent)).toEqual(["G", "G", "G"]);
    expect(part.getElementsByTagName("line")[1].textContent).toBe("2");
  });

  it("clé d'ut 4ᵉ ligne (aigus de Bare Necessities lus en ut) : notes remises en clé de sol", () => {
    const doc = new DOMParser().parseFromString(
      XML.replace("<sign>F</sign><line>4</line>", "<sign>C</sign><line>4</line>"),
      "application/xml",
    );
    const part = doc.querySelector("part")!;
    trebleClefOnly(part);
    // ut 4ᵉ ligne → sol 2ᵉ ligne : 8 degrés plus haut (La2 → Si3, Si2 → Do4)
    expect(pitches(part).slice(4, 6)).toEqual(["B3", "C4"]);
  });

  it("ne touche pas une partie déjà en clé de sol", () => {
    const doc = new DOMParser().parseFromString(XML.replace("<sign>F</sign><line>4</line>", "<sign>G</sign><line>2</line>"), "application/xml");
    expect(trebleClefOnly(doc.querySelector("part")!)).toBe(0);
  });

  it("à l'import d'une partition reconnue : corrigée et signalée", () => {
    const { xml, warnings } = prepareImport(XML, "Gariboldi 11.mxl");
    expect(xml).not.toContain("<sign>F</sign>");
    expect(warnings.some((w) => w.startsWith("clé de fa ou d'ut lue à la place de la clé de sol : 9 notes"))).toBe(true);
  });
});
