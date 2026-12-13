/**
 * Tessiture de la flûte : du Si3 (patte de si) au Ré7, en numéros MIDI — les mêmes bornes que
 * l'avertissement d'import (`scoreWarnings`). Une note plus grave ou plus aiguë ne peut pas être
 * jouée (ni reconnue au micro) : à l'import, on la ramène dans la tessiture, octave par octave.
 * Le plus souvent, c'est une erreur de reconnaissance (Audiveris) ou une partie écrite à l'octave.
 */
export const FLUTE_LOW = 59;
export const FLUTE_HIGH = 98;

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const kid = (el: Element, name: string) => Array.from(el.children).find((c) => c.localName === name) ?? null;

/** Octave à ajouter (+n) ou retirer (−n) pour qu'une note soit jouable à la flûte. */
export function octaveShift(midi: number): number {
  let shift = 0;
  while (midi + 12 * shift < FLUTE_LOW) shift++;
  while (midi + 12 * shift > FLUTE_HIGH) shift--;
  return shift;
}

/**
 * Ramène dans la tessiture de la flûte toutes les notes d'une partie (montées ou descendues
 * d'une ou plusieurs octaves). Renvoie le nombre de notes changées.
 */
export function foldToFluteRange(part: Element): number {
  let changed = 0;
  for (const note of Array.from(part.getElementsByTagName("note"))) {
    const pitch = kid(note, "pitch");
    const step = pitch && kid(pitch, "step")?.textContent?.trim();
    const octaveEl = pitch && kid(pitch, "octave");
    if (!pitch || !step || !(step in STEP) || !octaveEl) continue;
    const octave = Number(octaveEl.textContent);
    const alter = Math.round(Number(kid(pitch, "alter")?.textContent ?? 0));
    const shift = octaveShift((octave + 1) * 12 + STEP[step] + alter);
    if (shift === 0) continue;
    octaveEl.textContent = String(octave + shift);
    // une hampe ou une position verticale forcée n'aurait plus de sens à la nouvelle hauteur
    const stem = kid(note, "stem");
    if (stem && stem.textContent !== "none") stem.remove();
    note.removeAttribute("default-y");
    changed++;
  }
  return changed;
}

const LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
const SHARP_ORDER = ["F", "C", "G", "D", "A", "E", "B"];
export const ACCIDENTAL_ALTER: Record<string, number> = { sharp: 1, flat: -1, natural: 0, "double-sharp": 2, "sharp-sharp": 2, "flat-flat": -2 };

/** Altération donnée par l'armure (`fifths`) à une lettre. */
export function keyAlter(letter: string, fifths: number): number {
  const i = SHARP_ORDER.indexOf(letter);
  if (fifths > 0) return i < fifths ? 1 : 0;
  if (fifths < 0) return 6 - i < -fifths ? -1 : 0;
  return 0;
}

/**
 * Une flûte s'écrit toujours en clé de sol : une clé de fa dans sa partie est une erreur de
 * reconnaissance (Audiveris lit parfois la clé de sol d'un système comme une clé de fa, et tout
 * le système descend d'une octave et une sixte). La clé redevient une clé de sol et chaque note
 * reprend sa vraie hauteur, à la même place sur la portée (12 degrés plus haut, de la 4ᵉ ligne
 * en fa à la 2ᵉ en sol) ; son altération est recalculée (accident écrit, sinon accident
 * précédent dans la mesure, sinon armure). Renvoie le nombre de notes corrigées.
 */
export function trebleClefOnly(part: Element): number {
  let changed = 0;
  let bass = false;
  let fifths = 0;
  for (const measure of Array.from(part.children).filter((c) => c.localName === "measure")) {
    const inMeasure = new Map<string, number>();
    for (const el of Array.from(measure.children)) {
      if (el.localName === "attributes") {
        const f = Number(kid(kid(el, "key") ?? el, "fifths")?.textContent);
        if (kid(el, "key") && Number.isFinite(f)) fifths = f;
        for (const clef of Array.from(el.children).filter((c) => c.localName === "clef")) {
          const sign = kid(clef, "sign");
          const line = kid(clef, "line");
          bass = sign?.textContent?.trim() === "F" && (line?.textContent?.trim() ?? "4") === "4";
          if (!bass) continue;
          sign!.textContent = "G";
          if (line) line.textContent = "2";
          kid(clef, "clef-octave-change")?.remove();
        }
        continue;
      }
      if (el.localName !== "note" || !bass) continue;
      const pitch = kid(el, "pitch");
      const stepEl = pitch && kid(pitch, "step");
      const octaveEl = pitch && kid(pitch, "octave");
      const letter = stepEl?.textContent?.trim() ?? "";
      if (!pitch || !stepEl || !octaveEl || !LETTERS.includes(letter)) continue;
      const degree = Number(octaveEl.textContent) * 7 + LETTERS.indexOf(letter) + 12;
      const newLetter = LETTERS[degree % 7];
      const newOctave = Math.floor(degree / 7);
      const where = `${newLetter}${newOctave}`;
      const written = ACCIDENTAL_ALTER[kid(el, "accidental")?.textContent?.trim() ?? ""];
      if (written !== undefined) inMeasure.set(where, written);
      const alter = written ?? inMeasure.get(where) ?? keyAlter(newLetter, fifths);
      stepEl.textContent = newLetter;
      octaveEl.textContent = String(newOctave);
      const alterEl = kid(pitch, "alter");
      if (alter === 0) alterEl?.remove();
      else if (alterEl) alterEl.textContent = String(alter);
      else {
        const a = pitch.ownerDocument.createElementNS(pitch.namespaceURI, "alter");
        a.textContent = String(alter);
        pitch.insertBefore(a, octaveEl);
      }
      const stem = kid(el, "stem");
      if (stem && stem.textContent !== "none") stem.remove();
      el.removeAttribute("default-y");
      changed++;
    }
  }
  return changed;
}
