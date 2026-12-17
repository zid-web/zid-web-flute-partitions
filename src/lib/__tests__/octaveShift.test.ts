// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { withClosedOctaveShifts } from "../octaveShift";

const shift = (type: string, staff = 1, number = 1) =>
  `<direction placement="above"><direction-type><octave-shift type="${type}" number="${number}" size="8"/></direction-type><staff>${staff}</staff></direction>`;
const note = `<note><pitch><step>C</step><octave>6</octave></pitch><duration>4</duration><type>quarter</type></note>`;
const score = (...measures: string[]) =>
  `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">${measures
    .map((m, i) => `<measure number="${i + 1}">${m}</measure>`)
    .join("")}</part></score-partwise>`;
const shifts = (xml: string) =>
  Array.from(new DOMParser().parseFromString(xml, "application/xml").getElementsByTagName("octave-shift")).map((s) =>
    s.getAttribute("type"),
  );

describe("signes d'octave ouverts (Audiveris)", () => {
  it("retire un 8va sans fin, avec sa direction, sans toucher aux notes", () => {
    const out = withClosedOctaveShifts(score(shift("down") + note, note));
    expect(shifts(out)).toEqual([]);
    expect(out).not.toContain("<direction");
    expect(out.match(/<note>/g)).toHaveLength(2);
  });

  it("garde un signe complet", () => {
    const xml = score(shift("down") + note, note + shift("stop"));
    expect(withClosedOctaveShifts(xml)).toBe(xml);
  });

  it("apparie par portée : un signe ouvert sur une portée, complet sur l'autre", () => {
    const out = withClosedOctaveShifts(score(shift("down", 1) + shift("up", 2) + note, shift("stop", 2) + note));
    expect(shifts(out)).toEqual(["up", "stop"]);
  });

  it("retire une fin sans début et un signe rouvert avant sa fin", () => {
    const out = withClosedOctaveShifts(score(shift("stop") + note, shift("down") + note, shift("up") + note + shift("stop")));
    expect(shifts(out)).toEqual(["up", "stop"]);
  });
});
