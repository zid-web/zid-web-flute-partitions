/** Longue partition de flûte (MusicXML) pour les épreuves de durée : nuances, liaisons, staccatos, sauts. */
export function longScore(measures, bpm = 60) {
  const names = ["C", "D", "E", "F", "G", "A", "B"];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let step = 37; // degré diatonique : 7 × octave + nom
  const rhythms = [[2, 2, 2, 2], [1, 1, 1, 1, 2, 2], [4, 2, 2], [8], [3, 1, 2, 2], [1, 1, 1, 1, 1, 1, 1, 1]];
  const marks = ["p", "mp", "mf", "f"];
  let xml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>Endurance ${measures}</work-title></work><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list><part id="P1">`;
  let count = 0;
  for (let m = 1; m <= measures; m++) {
    xml += `<measure number="${m}">`;
    if (m === 1) xml += `<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="${bpm}"/></direction>`;
    if (m % 4 === 1) xml += `<direction placement="below"><direction-type><dynamics><${marks[Math.floor(random() * 4)]}/></dynamics></direction-type></direction>`;
    const r = rhythms[Math.floor(random() * rhythms.length)];
    const slur = r.length > 1 && random() < 0.6;
    r.forEach((d, i) => {
      step = Math.max(28, Math.min(47, step + Math.round((random() - 0.5) * 7)));
      const type = { 1: "eighth", 2: "quarter", 3: "quarter", 4: "half", 8: "whole" }[d];
      const marks = slur ? (i === 0 ? '<slur type="start" number="1"/>' : i === r.length - 1 ? '<slur type="stop" number="1"/>' : "") : d === 1 ? "<articulations><staccato/></articulations>" : "";
      xml += `<note><pitch><step>${names[step % 7]}</step><octave>${Math.floor(step / 7)}</octave></pitch><duration>${d}</duration><type>${type}</type>${d === 3 ? "<dot/>" : ""}${marks ? `<notations>${marks}</notations>` : ""}</note>`;
      count++;
    });
    xml += "</measure>";
  }
  return { xml: xml + "</part></score-partwise>", count, seconds: (measures * 240) / bpm };
}
