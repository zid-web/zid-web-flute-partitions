/**
 * Armures oubliées par Audiveris (logique pure, testée). Audiveris relit l'armure au début de
 * chaque système et la manque souvent (clé mal lue, scan penché) : il écrit alors « pas
 * d'armure », puis la « retrouve » au système suivant. Sur Gariboldi op. 132 n° 11 (sol majeur,
 * un dièse à chaque ligne), la moitié des systèmes passaient en do majeur et les fa ♯ en fa.
 *
 * Un vrai changement d'armure se fait après une double barre (ou une barre finale). Un
 * changement sans double barre est donc une erreur de lecture : les passages ainsi reliés
 * prennent la même armure, celle qui a le plus d'altérations (Audiveris oublie une armure ou
 * une partie de ses altérations, il n'en invente pas). Dièses et bémols mêlés : rien n'est touché.
 * Les notes sans accident écrit reçoivent l'altération de la nouvelle armure (ou celle d'un
 * accident précédent dans la mesure, ou de la note liée). Renvoie le nombre de notes changées.
 */
import { ACCIDENTAL_ALTER, keyAlter } from "./fluteRange";

const kid = (el: Element, name: string) => Array.from(el.children).find((c) => c.localName === name) ?? null;
const kids = (el: Element, name: string) => Array.from(el.children).filter((c) => c.localName === name);

const DOUBLE_BARS = new Set(["light-light", "light-heavy", "heavy-light", "heavy-heavy"]);

/** Le fichier vient-il d'Audiveris ? */
export function fromAudiveris(doc: Document): boolean {
  return Array.from(doc.getElementsByTagName("software")).some((s) => /audiveris/i.test(s.textContent ?? ""));
}

export function repairOmrKeys(part: Element): number {
  const measures = kids(part, "measure");
  if (measures.length === 0) return 0;
  const fifthsEl = (m: Element) => {
    for (const a of kids(m, "attributes")) {
      const f = kid(kid(a, "key") ?? a, "fifths");
      if (kid(a, "key") && f) return f;
    }
    return null;
  };
  const endsWithDoubleBar = (m: Element) =>
    kids(m, "barline").some((b) => b.getAttribute("location") !== "left" && DOUBLE_BARS.has(kid(b, "bar-style")?.textContent?.trim() ?? ""));

  // Passages d'armure, regroupés tant qu'aucune double barre ne les sépare.
  type Region = { start: number; fifths: number };
  const groups: Region[][] = [[]];
  let current: number | null = null;
  measures.forEach((m, i) => {
    const f = fifthsEl(m);
    const value = f ? Number(f.textContent) : current === null ? 0 : null;
    if (value === null || !Number.isFinite(value) || value === current) return;
    if (current !== null && endsWithDoubleBar(measures[i - 1])) groups.push([]);
    groups[groups.length - 1].push({ start: i, fifths: value });
    current = value;
  });

  // Armure voulue de chaque mesure.
  const target: number[] = [];
  const read: number[] = [];
  const regions = groups.flatMap((group) => {
    // Armure lue en entier là où elle a le plus d'altérations : Audiveris en oublie (1 ou 3 bémols
    // au lieu de 4), il n'en ajoute pas. Dièses et bémols mêlés : on ne devine pas.
    const signed = group.map((r) => r.fifths).filter((f) => f !== 0);
    const sameSign = signed.length > 0 && (signed.every((f) => f > 0) || signed.every((f) => f < 0));
    const fix = sameSign ? signed.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)) : null;
    return group.map((r) => ({ ...r, fix: fix ?? r.fifths }));
  });
  regions.forEach((r, j) => {
    const end = regions[j + 1]?.start ?? measures.length;
    for (let i = r.start; i < end; i++) {
      read[i] = r.fifths;
      target[i] = r.fix;
    }
  });
  if (target.every((t, i) => t === read[i])) return 0;

  // Armures réécrites au début de chaque passage corrigé.
  const doc = part.ownerDocument;
  const el = (name: string, text?: string) => {
    const e = doc.createElementNS(part.namespaceURI, name);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  measures.forEach((m, i) => {
    if (target[i] === read[i]) return;
    const f = fifthsEl(m);
    if (f) f.textContent = String(target[i]);
    else if (i === 0) {
      let attributes = kids(m, "attributes")[0];
      if (!attributes) attributes = m.insertBefore(el("attributes"), m.firstChild);
      const key = el("key");
      key.appendChild(el("fifths", String(target[i])));
      // ordre MusicXML : divisions, key, time, staves, …, clef
      const divisions = kid(attributes, "divisions");
      attributes.insertBefore(key, divisions ? divisions.nextSibling : attributes.firstChild);
    }
  });

  // Altérations des notes sans accident écrit.
  let changed = 0;
  const tied = new Map<string, number>();
  measures.forEach((m, i) => {
    const inMeasure = new Map<string, number>();
    for (const note of kids(m, "note")) {
      const pitch = kid(note, "pitch");
      const step = pitch && kid(pitch, "step")?.textContent?.trim();
      const octave = pitch && kid(pitch, "octave")?.textContent?.trim();
      if (!pitch || !step || !octave) continue;
      const where = step + octave;
      const written = ACCIDENTAL_ALTER[kid(note, "accidental")?.textContent?.trim() ?? ""];
      if (written !== undefined) inMeasure.set(where, written);
      const ties = kids(note, "tie").map((t) => t.getAttribute("type"));
      const current = Math.round(Number(kid(pitch, "alter")?.textContent ?? 0));
      let alter = current;
      if (target[i] !== read[i]) {
        alter = written ?? (ties.includes("stop") ? tied.get(where) : undefined) ?? inMeasure.get(where) ?? keyAlter(step, target[i]);
      }
      if (ties.includes("start")) tied.set(where, alter);
      if (alter === current) continue;
      const alterEl = kid(pitch, "alter");
      if (alter === 0) alterEl?.remove();
      else if (alterEl) alterEl.textContent = String(alter);
      else pitch.insertBefore(el("alter", String(alter)), kid(pitch, "octave"));
      changed++;
    }
  });
  return changed;
}
