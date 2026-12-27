import { readFileSync } from "node:fs";

/**
 * Partitions du banc de mesure : les mêmes notes pour toutes les versions du moteur.
 * Temps en secondes, vélocités 0–1 : celles que l'application donne aux nuances écrites.
 */
export const DYN = { p: 0.47, mp: 0.58, mf: 0.68, f: 0.8 };
const n = (midi, start, duration, velocity = DYN.mf, more = {}) => ({ midi, start, duration, velocity, slurred: false, ...more });

/** Suite de notes [midi, temps] à `bpm` ; `legato` lie tout le groupe. */
function line(list, { bpm = 100, v = DYN.mf, legato = false, gate, at = 0 } = {}) {
  let t = at;
  return list.map(([midi, beats], i) => {
    const d = (beats * 60) / bpm;
    const note = n(midi, t, d, typeof v === "function" ? v(i / (list.length - 1)) : v, { slurred: legato && i < list.length - 1, ...(gate ? { gate } : {}) });
    t += d;
    return note;
  });
}
const all = (midis, beats) => midis.map((m) => [m, beats]);
const range = (a, b, step = 1) => Array.from({ length: Math.floor((b - a) / step) + 1 }, (_, i) => a + i * step);
const SCALE = [0, 2, 4, 5, 7, 9, 11];
const major = (from, to, tonic = 60) => range(from, to).filter((m) => SCALE.includes((((m - tonic) % 12) + 12) % 12));
const join = (...parts) => {
  let t = 0;
  return parts.flatMap((p) => {
    const moved = p.map((x) => ({ ...x, start: x.start + t }));
    const last = moved[moved.length - 1];
    t = last.start + last.duration;
    return moved;
  });
};

const INTERVALS = [1, 2, 3, 4, 5, 7, 9, 12];
const legatoPairs = [62, 69, 74, 79, 84].flatMap((low, k) => INTERVALS.map((iv, j) => ((j + k) % 2 ? [low + iv, low] : [low, low + iv])));
const chant = [[74, 2], [76, 1], [79, 1], [78, 2], [74, 1], [71, 1], [72, 1.5], [74, 0.5], [76, 1], [72, 1], [74, 4], [79, 2], [81, 1], [83, 1], [84, 2], [83, 1], [81, 1], [79, 1.5], [78, 0.5], [76, 1], [78, 1], [79, 4]];

/** Mesures : un événement isolé par note ou par paire. */
export const MEASURES = {
  // tous les demi-tons Si3–Ré7, notes séparées par un silence
  chromatique: range(59, 98).map((m, i) => n(m, i * 1.6, 1.2)),
  // les quatre nuances, sur des hauteurs enregistrées et transposées
  nuances: [60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96].flatMap((m, i) => Object.values(DYN).map((v, k) => n(m, (i * 4 + k) * 2.6, 2, v))),
  detachees: range(60, 95).flatMap((m, i) => [n(m, i * 0.8, 0.4, [DYN.p, DYN.mf, DYN.f][i % 3], { gate: 0.5 })]),
  // son droit (piano) : le raccord seul ; vibré (mezzo-forte) : à comparer au vibrato sans liaison
  liaisons: legatoPairs.flatMap(([a, b], i) => [n(a, i * 2, 0.7, DYN.p, { slurred: true }), n(b, i * 2 + 0.7, 0.7, DYN.p)]),
  "liaisons-vibrees": legatoPairs.flatMap(([a, b], i) => [n(a, i * 2, 0.7, DYN.mf, { slurred: true }), n(b, i * 2 + 0.7, 0.7)]),
  tenues: [62, 69, 74, 79, 84, 91].flatMap((m, i) => [DYN.p, DYN.mf, DYN.f].map((v, k) => n(m, (i * 3 + k) * 5, 4.2, v))),
};

/** Phrases à écouter (section « batterie de tests musicaux »). */
export const PHRASES = {
  "01-gamme-lente": line(all([...major(60, 96), ...major(60, 95).reverse()], 1), { bpm: 90, legato: true }),
  "02-gamme-rapide": line(all([...major(62, 91, 62), ...major(62, 90, 62).reverse()], 0.25), { bpm: 116, legato: true }),
  "03-phrase-legato": line(chant.slice(0, 11), { bpm: 80, legato: true }),
  "04-phrase-staccato": line(all([74, 78, 81, 78, 74, 78, 81, 86, 85, 81, 76, 81, 85, 81, 76, 73, 74, 78, 81, 78, 74], 0.5), { bpm: 112, gate: 0.5 }),
  "05-registres": line(all([64, 76, 88, 76, 64, 79, 91, 79, 67, 81, 93, 81, 69, 72, 84, 96, 84, 72, 60], 1), { bpm: 84 }),
  "06-notes-longues": join(line([[69, 4], [74, 4], [81, 4]], { bpm: 60, v: DYN.p }), line([[69, 4], [74, 4], [81, 4]], { bpm: 60, v: DYN.f })),
  "07-crescendo-decrescendo": join(
    line(all([67, 69, 71, 72, 74, 76, 78, 79], 1), { bpm: 84, legato: true, v: (x) => DYN.p + (DYN.f - DYN.p) * x }),
    line(all([79, 78, 76, 74, 72, 71, 69, 67], 1), { bpm: 84, legato: true, v: (x) => DYN.f - (DYN.f - DYN.p) * x }),
  ),
  "08-grands-intervalles": line(all([62, 74, 66, 78, 69, 81, 62, 81, 67, 86, 71, 88, 74, 91, 79, 62], 1), { bpm: 88, legato: true }),
  "09-nuances-changeantes": join(...[DYN.p, DYN.f, DYN.mp, DYN.mf, DYN.f, DYN.p].map((v, i) => line(all([[74, 76, 78, 79], [81, 79, 78, 76], [74, 73, 74, 76], [78, 79, 81, 83], [84, 83, 81, 79], [78, 76, 74, 74]][i], 1), { bpm: 96, v, legato: true }))),
  "10-phrase-musicale": join(
    line(chant.slice(0, 11), { bpm: 76, legato: true, v: DYN.mf }),
    line(all([79, 78, 79, 81, 79, 74], 0.5), { bpm: 76, v: DYN.p, gate: 0.5 }),
    line(chant.slice(11), { bpm: 76, legato: true, v: (x) => DYN.mf + (DYN.f - DYN.mf) * Math.sin(Math.PI * x) }),
  ),
};

const pairs = (list, v) => list.flatMap(([a, b], i) => [n(a, i * 1.7, 0.7, v, { slurred: true }), n(b, i * 1.7 + 0.7, 0.8, v)]);
const rest = (part, seconds, at) => part.map((x) => ({ ...x, start: x.start + at + seconds }));
const after = (...parts) => {
  // comme join, avec une respiration entre les parties
  let out = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    out = [...out, ...(last ? rest(p, 0.5, last.start + last.duration) : p)];
  }
  return out;
};
// « Amazing Grace » (1779–1835, domaine public) : mélodie que chacun a déjà entendue jouée par un musicien
const GRACE = [[[69, 1], [74, 2], [78, 0.5], [74, 0.5], [78, 2], [76, 1], [74, 2], [71, 1], [69, 2]], [[69, 1], [74, 2], [78, 0.5], [74, 0.5], [78, 2], [76, 1], [81, 4]]];
const swell = (a, b) => (x) => a + (b - a) * Math.sin(Math.PI * Math.min(1, x * 0.75));

/**
 * Extraits du test d'écoute. `morceaux` : notes exactes que l'application envoie au moteur pour des
 * partitions du catalogue (captées par `capter.mjs`). Les autres sont construits pour faire entendre les
 * défauts relevés dans RESULTATS.md (`couverture.py` vérifie qu'ils y sont tous).
 */
export const LISTENING = {
  ...JSON.parse(readFileSync(new URL("ecoute-morceaux.json", import.meta.url), "utf8")),
  grace: after(...GRACE.map((p) => line(p, { bpm: 88, legato: true, v: swell(DYN.mp, DYN.f) }))),
  nuances: after(...[DYN.p, DYN.mf, DYN.f].map((v) => line([[74, 1], [76, 1], [79, 1], [78, 1], [74, 2]], { bpm: 88, legato: true, v }))),
  aigu: after(...[DYN.p, DYN.f].map((v) => line([[84, 1], [88, 1], [91, 1], [93, 1], [91, 1], [88, 2]], { bpm: 88, legato: true, v }))),
  grave: after(line([[60, 2], [64, 2]], { bpm: 80, v: DYN.p }), line([[60, 2]], { bpm: 80, v: DYN.f }), line([[60, 1], [61, 1], [62, 1], [63, 1], [64, 2]], { bpm: 80, legato: true })),
  tenues: after(line([[69, 3]], { bpm: 60, v: DYN.mp }), line([[74, 3]], { bpm: 60, v: DYN.mf }), line([[79, 3]], { bpm: 60, v: DYN.f }), line([[84, 3]], { bpm: 60, v: DYN.mf })),
  // le moteur alterne ses prises : cet ordre retombe sur celles des défauts relevés
  "liaisons-medium": pairs([[62, 65], [64, 62], [69, 71], [62, 63], [74, 62], [74, 75]], DYN.mf),
  "liaisons-aigu": pairs([[86, 74], [79, 91], [79, 86], [86, 84], [88, 84], [84, 87], [84, 93], [91, 84], [96, 84]], DYN.mf),
  detachees: after(line(all([72, 75, 78, 81, 78, 75], 0.5), { bpm: 75, v: DYN.p, gate: 0.5 }), line(all([64, 67, 70, 76, 82, 88], 0.5), { bpm: 75, v: DYN.mf, gate: 0.5 }), line(all([80, 77, 74, 71, 68], 0.5), { bpm: 75, v: DYN.f, gate: 0.5 })),
  gamme: line(all(major(60, 77), 1), { bpm: 90, legato: true }),
};
