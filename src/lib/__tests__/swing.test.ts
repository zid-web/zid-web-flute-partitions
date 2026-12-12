// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { measureTimeline, pianoNotes } from "../accompaniment";
import { prepareImport } from "../import";
import { STRAIGHT, TRIPLET_SWING, copySwingMarks, partSwingMap, swingFromWords, swingTime } from "../swing";

const parse = (xml: string) => new DOMParser().parseFromString(xml, "application/xml");
const firstPart = (xml: string) => parse(xml).getElementsByTagName("part")[0];

/** Mesure de 4/4 en croches (divisions = 2) : `notes` = hauteurs, « r » = silence. */
const eighths = (notes: string[], inner = "") =>
  `<measure>${inner}${notes
    .map((n) =>
      n === "r"
        ? "<note><rest/><duration>1</duration><type>eighth</type></note>"
        : `<note><pitch><step>${n[0]}</step><octave>${n[1]}</octave></pitch><duration>1</duration><type>eighth</type></note>`,
    )
    .join("")}</measure>`;
const score = (parts: { id: string; name: string; measures: string[] }[], attrs = true) =>
  `<?xml version="1.0"?><score-partwise><part-list>${parts
    .map((p) => `<score-part id="${p.id}"><part-name>${p.name}</part-name></score-part>`)
    .join("")}</part-list>${parts
    .map(
      (p) =>
        `<part id="${p.id}">${p.measures
          .map((m, i) =>
            i === 0 && attrs
              ? m.replace("<measure>", '<measure><attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><sound tempo="60"/>')
              : m,
          )
          .join("")}</part>`,
    )
    .join("")}</score-partwise>`;
const swingSound = '<direction><direction-type><words>Swing</words></direction-type></direction>';

describe("swingTime", () => {
  it("sans swing : rien ne bouge", () => {
    expect(swingTime(0.5, STRAIGHT)).toBe(0.5);
    expect(swingTime(1.5, undefined)).toBe(1.5);
  });

  it("swing en triolet : le « et » tombe au 2/3 du temps, les temps ne bougent pas", () => {
    expect(swingTime(0, TRIPLET_SWING)).toBeCloseTo(0);
    expect(swingTime(0.5, TRIPLET_SWING)).toBeCloseTo(2 / 3);
    expect(swingTime(1, TRIPLET_SWING)).toBeCloseTo(1);
    expect(swingTime(3.5, TRIPLET_SWING)).toBeCloseTo(3 + 2 / 3);
    expect(swingTime(4, TRIPLET_SWING)).toBeCloseTo(4);
  });

  it("doubles croches balancées : seules les doubles croches du « et » bougent", () => {
    const s = { ratio: 2 / 3, unit: 0.25 };
    expect(swingTime(0.25, s)).toBeCloseTo(1 / 3);
    expect(swingTime(0.5, s)).toBeCloseTo(0.5);
  });
});

describe("lecture du swing dans la partition", () => {
  it("texte « Swing », puis « Straight »", () => {
    expect(swingFromWords("Bright tempo (with spirit) – swing")).toEqual(TRIPLET_SWING);
    expect(swingFromWords("Straight 8ths")).toEqual(STRAIGHT);
    expect(swingFromWords("Allegro")).toBeNull();
    const xml = score([
      { id: "P1", name: "Flute", measures: [eighths(["C5"], swingSound), eighths(["C5"]), eighths(["C5"], "<direction><direction-type><words>Straight</words></direction-type></direction>")] },
    ]);
    expect(partSwingMap(firstPart(xml))).toEqual([TRIPLET_SWING, TRIPLET_SWING, STRAIGHT]);
  });

  it("<sound><swing> de MusicXML 4 et « ♫ = ♩ ♪ en triolet »", () => {
    const sound = '<sound><swing><first>3</first><second>1</second><swing-type>eighth</swing-type></swing></sound>';
    const relation =
      "<direction><direction-type><metronome><metronome-note><metronome-type>eighth</metronome-type></metronome-note><metronome-note><metronome-type>eighth</metronome-type></metronome-note><metronome-relation>equals</metronome-relation><metronome-note><metronome-type>quarter</metronome-type><metronome-tuplet type=\"start\"><actual-notes>3</actual-notes><normal-notes>2</normal-notes></metronome-tuplet></metronome-note><metronome-note><metronome-type>eighth</metronome-type><metronome-tuplet type=\"stop\"><actual-notes>3</actual-notes><normal-notes>2</normal-notes></metronome-tuplet></metronome-note></metronome></direction-type></direction>";
    const xml = score([{ id: "P1", name: "Flute", measures: [eighths(["C5"], sound), eighths(["C5"], relation)] }]);
    expect(partSwingMap(firstPart(xml))).toEqual([{ ratio: 0.75, unit: 0.5 }, TRIPLET_SWING]);
  });

  it("recopié dans une partie qui ne l'indique pas", () => {
    const xml = score([{ id: "P1", name: "Piano", measures: [eighths(["C4"]), eighths(["C4"]), eighths(["C4"])] }]);
    const part = firstPart(xml);
    copySwingMarks([STRAIGHT, TRIPLET_SWING, TRIPLET_SWING], part);
    expect(partSwingMap(part)[1].ratio).toBeCloseTo(2 / 3);
    expect(partSwingMap(part)[0]).toEqual(STRAIGHT);
  });
});

describe("notes jouées en swing", () => {
  it("les croches du « et » commencent plus tard, la paire garde sa durée", () => {
    const xml = score([{ id: "P1", name: "Flute", measures: [eighths(["C5", "D5", "E5", "F5", "G5", "A5", "B5", "C6"], swingSound)] }]);
    expect(measureTimeline(xml).swing?.[0].ratio).toBeCloseTo(2 / 3);
    const notes = pianoNotes(xml);
    // tempo 60 : une noire = 1 s
    expect(notes.map((n) => Number(n.startSec.toFixed(3)))).toEqual([0, 0.667, 1, 1.667, 2, 2.667, 3, 3.667]);
    expect(notes[0].seconds).toBeCloseTo(2 / 3);
    expect(notes[1].seconds).toBeCloseTo(1 / 3);
  });

  it("sans indication de swing : croches égales", () => {
    const xml = score([{ id: "P1", name: "Flute", measures: [eighths(["C5", "D5", "E5", "F5", "G5", "A5", "B5", "C6"])] }]);
    expect(pianoNotes(xml).map((n) => n.startSec)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  });

  it("à l'import flûte + piano, le piano garde le swing écrit au-dessus de la flûte", () => {
    const xml = score([
      { id: "P1", name: "Flute", measures: [eighths(["C5", "D5", "E5", "F5", "G5", "A5", "B5", "C6"], swingSound)] },
      { id: "P2", name: "Piano", measures: [eighths(["C3", "D3", "E3", "F3", "G3", "A3", "B3", "C4"])] },
    ]);
    const p = prepareImport(xml, "swing.musicxml");
    expect(p.accompaniment).toBeDefined();
    expect(pianoNotes(p.accompaniment!)[1].startSec).toBeCloseTo(2 / 3);
  });
});
