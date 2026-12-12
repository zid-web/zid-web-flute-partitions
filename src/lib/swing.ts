/**
 * Swing : croches (ou doubles croches) jouées inégales, la première plus longue.
 * Lu dans la partition MusicXML, mesure par mesure, comme le tempo :
 * - `<sound><swing>` (MusicXML 4) : `<first>2</first><second>1</second>` = swing en triolet,
 *   `<straight/>` = retour aux croches égales, `<swing-type>16th</swing-type>` = doubles croches ;
 * - l'indication écrite « ♫ = ♩ ♪ en triolet » (`<metronome>` avec `<metronome-relation>`) ;
 * - un texte « Swing », « Swing feel »… (et « Straight », « even 8ths » pour l'arrêter).
 * Le swing ne déplace que les notes qui tombent sur la 2ᵉ moitié d'un temps (le « et ») :
 * `swingTime` transforme une position dans la mesure (en noires) en position jouée.
 */

export interface Swing {
  /** Part de la paire jouée par la première note : 0,5 = égal, 2/3 = swing en triolet. */
  ratio: number;
  /** Valeur balancée, en noires : 0,5 = croches, 0,25 = doubles croches. */
  unit: number;
}

export const STRAIGHT: Swing = { ratio: 0.5, unit: 0.5 };
export const TRIPLET_SWING: Swing = { ratio: 2 / 3, unit: 0.5 };

const childrenNamed = (el: Element, name: string) => Array.from(el.children).filter((c) => c.localName === name);
const measuresOf = (part: Element) => childrenNamed(part, "measure");

/** `<swing>` de MusicXML 4 → swing (null si illisible). */
function readSwingElement(el: Element): Swing | null {
  if (childrenNamed(el, "straight").length) return STRAIGHT;
  const first = Number(childrenNamed(el, "first")[0]?.textContent);
  const second = Number(childrenNamed(el, "second")[0]?.textContent);
  if (!(first > 0) || !(second > 0)) return null;
  const type = childrenNamed(el, "swing-type")[0]?.textContent?.trim();
  return { ratio: first / (first + second), unit: type === "16th" ? 0.25 : 0.5 };
}

/** Texte écrit au-dessus de la portée → swing, retour au droit, ou rien. */
export function swingFromWords(words: string): Swing | null {
  const t = words.toLowerCase();
  if (/\b(straight|even\s*(8ths|eighths|quavers)|non[\s-]?swing|croches\s+égales)\b/.test(t)) return STRAIGHT;
  if (/\bswing/.test(t)) return TRIPLET_SWING;
  return null;
}

/** « ♫ = ♩ ♪ en triolet » : une relation métronomique dont la 2ᵉ partie est en triolet. */
function isSwingRelation(metronome: Element): boolean {
  if (!childrenNamed(metronome, "metronome-relation").length) return false;
  return metronome.getElementsByTagName("metronome-tuplet").length > 0;
}

/** Swing indiqué dans une mesure (null si rien n'y change). */
function measureSwing(measure: Element): Swing | null {
  let found: Swing | null = null;
  for (const el of Array.from(measure.getElementsByTagName("swing"))) {
    if (el.parentElement?.localName === "sound") found ??= readSwingElement(el);
  }
  if (found) return found;
  for (const m of Array.from(measure.getElementsByTagName("metronome"))) if (isSwingRelation(m)) return TRIPLET_SWING;
  for (const w of Array.from(measure.getElementsByTagName("words"))) {
    const s = swingFromWords(w.textContent ?? "");
    if (s) return s;
  }
  return null;
}

/** Une partie indique-t-elle elle-même le swing (ou son arrêt) ? */
export function hasSwingMarks(part: Element): boolean {
  return measuresOf(part).some((m) => measureSwing(m) !== null);
}

/** Swing en vigueur au début de chaque mesure d'une partie (droit sans indication). */
export function partSwingMap(part: Element): Swing[] {
  let current = STRAIGHT;
  return measuresOf(part).map((m) => (current = measureSwing(m) ?? current));
}

/** Swing de chaque mesure d'une partition : celui de la première partie qui l'indique. */
export function swingMap(parts: Element[]): Swing[] {
  const marked = parts.find(hasSwingMarks) ?? parts[0];
  return marked ? partSwingMap(marked) : [];
}

export const isStraight = (s: Swing | undefined): boolean => !s || Math.abs(s.ratio - 0.5) < 1e-9;

/**
 * Position jouée d'une position écrite `q` (en noires depuis le début de la mesure) : dans chaque
 * paire de valeurs balancées, la 1ʳᵉ s'allonge et la 2ᵉ commence plus tard. Les débuts de temps
 * ne bougent pas, la musique ne dérive donc jamais.
 */
export function swingTime(q: number, swing: Swing | undefined): number {
  if (!swing || isStraight(swing)) return q;
  const pair = 2 * swing.unit;
  const k = Math.floor(q / pair + 1e-9);
  const f = Math.max(0, q - k * pair);
  const first = swing.ratio * pair;
  const played = f < swing.unit ? (f / swing.unit) * first : first + ((f - swing.unit) / swing.unit) * (pair - first);
  return k * pair + played;
}

/**
 * Recopie le swing dans une partie qui ne l'indique pas (quand on ne garde que le piano ou la
 * flûte, comme pour le tempo) : un `<sound><swing>` à chaque changement.
 */
export function copySwingMarks(map: Swing[], part: Element): void {
  const measures = measuresOf(part);
  const ns = part.namespaceURI;
  map.forEach((s, i) => {
    const prev = i > 0 ? map[i - 1] : STRAIGHT;
    const measure = measures[i];
    if (!measure || (s.ratio === prev.ratio && s.unit === prev.unit)) return;
    const doc = part.ownerDocument;
    const sound = doc.createElementNS(ns, "sound");
    const swing = doc.createElementNS(ns, "swing");
    if (isStraight(s)) swing.appendChild(doc.createElementNS(ns, "straight"));
    else {
      // ratio en nombres entiers (2:1 pour le triolet)
      const second = 100;
      const first = Math.round((s.ratio / (1 - s.ratio)) * second);
      for (const [name, value] of [
        ["first", String(first)],
        ["second", String(second)],
        ["swing-type", s.unit === 0.25 ? "16th" : "eighth"],
      ]) {
        const e = doc.createElementNS(ns, name);
        e.textContent = value;
        swing.appendChild(e);
      }
    }
    sound.appendChild(swing);
    measure.insertBefore(sound, measure.firstChild);
  });
}
