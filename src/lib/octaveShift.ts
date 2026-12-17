/**
 * Signes d'octave (8va, 8vb, 15ma) laissés ouverts : Audiveris perd souvent la fin de la ligne
 * pointillée (`<octave-shift type="stop">`), et OpenSheetMusicDisplay plante alors à l'affichage
 * (« undefined is not an object (evaluating 'i.realValue') »). En MusicXML, la hauteur écrite des
 * notes est déjà la hauteur réelle : retirer un signe sans fin (ou une fin sans début) ne change
 * aucun son, seulement l'affichage du « 8va ». Pur : DOM seulement.
 */

const kids = (el: Element, name: string): Element[] => Array.from(el.children).filter((c) => c.localName === name);

/** Retire les signes d'octave sans fin (ou fins sans début) d'une partie ; rend leur nombre. */
export function dropUnpairedOctaveShifts(part: Element): number {
  const open = new Map<string, Element>();
  const unpaired: Element[] = [];
  for (const shift of Array.from(part.getElementsByTagName("octave-shift"))) {
    const direction = shift.closest("direction");
    const staff = direction ? (kids(direction, "staff")[0]?.textContent?.trim() ?? "1") : "1";
    const key = `${staff}/${shift.getAttribute("number") ?? "1"}`;
    const type = shift.getAttribute("type");
    if (type === "stop") {
      if (open.has(key)) open.delete(key);
      else unpaired.push(shift);
    } else if (type === "up" || type === "down") {
      const previous = open.get(key);
      if (previous) unpaired.push(previous); // nouveau signe avant la fin du précédent
      open.set(key, shift);
    }
  }
  for (const s of open.values()) if (!unpaired.includes(s)) unpaired.push(s);
  for (const shift of unpaired) {
    const directionType = shift.parentElement;
    shift.remove();
    if (directionType?.localName === "direction-type" && directionType.children.length === 0) {
      const direction = directionType.parentElement;
      directionType.remove();
      if (direction?.localName === "direction" && kids(direction, "direction-type").length === 0) direction.remove();
    }
  }
  return unpaired.length;
}

/** Partition prête pour l'affichage : signes d'octave ouverts retirés dans toutes les parties. */
export function withClosedOctaveShifts(xml: string): string {
  if (!xml.includes("octave-shift")) return xml;
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return xml;
  let dropped = 0;
  for (const part of kids(doc.documentElement, "part")) dropped += dropUnpairedOctaveShifts(part);
  return dropped ? new XMLSerializer().serializeToString(doc) : xml;
}
