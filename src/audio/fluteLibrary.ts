/**
 * Banque de prises réelles de flûte traversière et choix de la prise à jouer (logique pure, testée).
 *
 * Deux sources, toutes deux de vrais enregistrements :
 *  - VSCO-2 CE (CC0), livrée avec l'application : `public/samples/flute-vsco/` ;
 *  - Philharmonia Orchestra : sa licence interdit de redistribuer les prises « telles quelles, comme
 *    échantillons ou dans un instrument échantillonné ». Elle n'est donc jamais livrée : chacun peut
 *    importer sa propre copie, gardée sur son appareil (`philharmonia.ts`).
 */
import { midiToName } from "../lib/notes";

export type Bank = "vsco" | "philharmonia";
/** Tenue droite, tenue avec le vibrato du flûtiste, note détachée (elle finit d'elle-même). */
export type TakeKind = "tenue" | "vibrato" | "detachee";

export interface FluteTake {
  id: string;
  bank: Bank;
  kind: TakeKind;
  midi: number;
  /** Force à laquelle la note a été jouée, sur l'échelle MIDI des nuances écrites (p 56, mf 88, f 104). */
  velocity: number;
  /** Nom de la nuance de la prise. */
  dynamic: string;
  take: number;
  /** Instants dans le fichier (s) : départ entendu (demi-niveau), son établi, fin du son tenu. */
  attack: number;
  ready: number;
  end: number;
  /** Vraie fin de la note : début du passage gardé, et instant où elle s'éteint (demi-niveau). */
  tail: number;
  tailEnd: number;
  /** Prise détachée : plus long passage de volume régulier, début et fin (s). Le seul qu'on peut répéter. */
  even?: readonly number[];
  /** Sommets du vibrato du flûtiste (s). */
  vib?: readonly number[];
  /** Rapport signal/bruit de l'enregistrement brut (dB), s'il est connu. */
  snr?: number;
  /** Écart de justesse de l'enregistrement, corrigé à la lecture. */
  cents: number;
  bytes: number;
}

/** Transposition maximale d'une prise (demi-tons) : au-delà, le timbre se déforme. */
export const MAX_SHIFT = 2;

/** Ligne de `library.json`, écrite par `scripts/flute_library.py`. */
export interface VscoRow {
  file: string;
  kind: "susNV" | "susvib" | "expvib" | "stac";
  midi: number;
  layer: number;
  take: number;
  seconds: number;
  cents: number;
  attack: number;
  ready: number;
  end: number;
  tail: number;
  tailEnd: number;
  /** Signal/bruit de l'enregistrement brut et correction de salle moyenne (dB). */
  snr: number;
  correction: number;
  even?: number[];
  vib?: number[];
  bytes: number;
}

/** Nuances réellement enregistrées, selon le nombre de couches de la note : [force, nom]. */
const STACCATO_LAYERS: Record<number, [number, string][]> = {
  2: [[56, "p"], [104, "f"]],
  3: [[56, "p"], [88, "mf"], [104, "f"]],
  4: [[45, "pp"], [67, "mp"], [88, "mf"], [104, "f"]],
};

/** Prises VSCO jouables. Les notes enflées (expvib) servent à la comparaison, pas à la lecture. */
export function vscoTakes(rows: VscoRow[]): FluteTake[] {
  const layersOf = (r: VscoRow) =>
    [...new Set(rows.filter((o) => o.kind === r.kind && o.midi === r.midi).map((o) => o.layer))].sort((a, b) => a - b);
  return rows
    .filter((r) => r.kind !== "expvib")
    .map((r) => {
      const layers = layersOf(r);
      const rank = layers.indexOf(r.layer);
      const [velocity, dynamic] =
        r.kind === "susvib"
          ? ([88, "mf"] as const)
          : r.kind === "stac"
            ? (STACCATO_LAYERS[layers.length]?.[rank] ?? ([88, "mf"] as const))
            : // tenue droite : douce ou forte ; le Do7 n'a qu'une prise, forte
              layers.length > 1 && rank === 0
              ? ([56, "p"] as const)
              : ([104, "f"] as const);
      return {
        id: r.file,
        bank: "vsco" as const,
        kind: r.kind === "stac" ? "detachee" : r.kind === "susvib" ? "vibrato" : "tenue",
        midi: r.midi,
        velocity,
        dynamic,
        take: r.take,
        attack: r.attack,
        ready: r.ready,
        end: r.end,
        tail: r.tail,
        tailEnd: r.tailEnd,
        even: r.even,
        vib: r.vib,
        snr: r.snr,
        cents: r.cents,
        bytes: r.bytes,
      };
    });
}

/** Note à jouer, telle que la partition la demande. */
export interface NoteRequest {
  midi: number;
  /** Durée réellement sonnante (s). */
  sounding: number;
  /** Force 0–127. */
  velocity: number;
  /** Staccato écrit (part jouée de la durée ≤ 0,6). */
  staccato: boolean;
  /** Entrée liée : on n'entend pas l'attaque de la prise. */
  slurredIn: boolean;
  /** Prise de la note juste avant, dans la même phrase. */
  previous?: FluteTake;
}

/** Note brève et détachée : on veut une prise détachée, avec sa propre attaque et sa propre fin. */
export function wantsDetached(n: NoteRequest): boolean {
  return !n.slurredIn && (n.sounding <= 0.28 || (n.staccato && n.sounding <= 0.6));
}

/** Sous ce rapport signal/bruit, une prise n'est prise qu'à défaut d'une autre. */
export const MIN_SNR = 45;
/** Trait rapide : un flûtiste n'y vibre pas. */
const FAST = 0.3;

/** Raccord au milieu d'une prise détachée (s). */
export const SHORT_FADE = 0.015;
/** Fin du passage qu'on peut reprendre : dans la partie qui faiblit, chaque reprise s'entendrait. */
export const loopEnd = (t: FluteTake) => t.even?.[1] ?? t.attack;
/** Longueur (s) du milieu d'une prise détachée qu'on peut reprendre sans toucher à l'attaque ni à la fin ; 0 si trop court. */
export function stretch(t: FluteTake): number {
  const middle = t.even ? t.even[1] - t.even[0] - SHORT_FADE : 0;
  return middle >= 0.02 ? middle : 0;
}
/** Reprises au plus d'un même milieu : au-delà, une prise tenue sonne plus naturel. */
const MAX_REPEATS = 3;

/**
 * Coût d'une prise pour une note (0 = idéale) : hauteur, nuance, articulation, durée, qualité de
 * l'enregistrement et continuité avec la note précédente. Infini si la prise ne peut pas servir.
 */
export function takeCost(t: FluteTake, n: NoteRequest): number {
  const shift = Math.abs(t.midi - n.midi);
  if (shift > MAX_SHIFT) return Infinity;
  let cost = shift * 0.8 + Math.abs(t.velocity - n.velocity) / 12;
  if (t.kind === "detachee") {
    // une prise brève ne tient pas une note plus longue qu'elle, et n'a pas de milieu où entrer
    const missing = n.sounding - (t.tailEnd - t.attack);
    if (n.slurredIn || missing > 0.15) return Infinity;
    cost += Math.max(0, missing - 0.02) * (missing <= MAX_REPEATS * stretch(t) + 0.02 ? 6 : 60) + (wantsDetached(n) ? 0 : 1);
  } else if (wantsDetached(n)) {
    cost += t.kind === "tenue" ? 1.5 : 2;
  } else {
    // Note longue : vibrato du flûtiste ; note brève : son droit ; trait rapide : jamais de vibrato.
    if (t.kind === "tenue") cost += n.sounding >= 1.5 ? 1.2 : n.sounding >= 0.8 ? 0.4 : 0;
    else cost += n.sounding < FAST ? 2 : n.sounding < 0.8 ? 0.3 : 0;
    // Prise trop courte : il faudrait la prolonger en boucle.
    if (t.end - (n.slurredIn ? t.ready + SLUR_SKIP : t.attack) < n.sounding - 0.05) cost += 1.5;
  }
  // Attaque trop lente pour une note rapide.
  if (!n.slurredIn) cost += Math.min(2, Math.max(0, t.attack - 0.06) / Math.max(0.05, n.sounding));
  if (t.snr !== undefined && t.snr < MIN_SNR) cost += 0.6;
  const prev = n.previous;
  if (prev) {
    // Même phrase, même jeu : pas de son droit et vibré en alternance d'une note liée à l'autre,
    // ni de changement de couche quand la nuance n'a presque pas bougé.
    if (n.slurredIn && prev.kind !== "detachee" && prev.kind !== t.kind) cost += 0.9;
    if (prev.kind === t.kind && prev.velocity !== t.velocity) cost += 0.5;
    // la même attaque deux fois de suite s'entend
    if (!n.slurredIn && prev.id === t.id) cost += 0.5;
  }
  return cost;
}

/** Entrée liée : on commence dans le son établi, ce délai après `ready`. */
export const SLUR_SKIP = 0.1;

/** Prises équivalentes pour cette note, la meilleure d'abord (même jeu, même nuance). */
export function equivalentTakes(takes: readonly FluteTake[], n: NoteRequest): FluteTake[] {
  let best: FluteTake | undefined;
  let bestCost = Infinity;
  const costs = new Map<FluteTake, number>();
  for (const t of takes) {
    const c = takeCost(t, n);
    if (c === Infinity) continue;
    costs.set(t, c);
    // à égalité, la prise du dessus : descendre un peu un son reste plus naturel que le monter
    if (c < bestCost - 1e-9 || (Math.abs(c - bestCost) <= 1e-9 && best !== undefined && t.midi > best.midi)) {
      best = t;
      bestCost = c;
    }
  }
  if (!best) return [];
  const b = best;
  const same = [...costs.keys()].filter(
    (t) => t !== b && t.bank === b.bank && t.kind === b.kind && t.velocity === b.velocity && costs.get(t)! <= bestCost + (t.midi === b.midi ? 0.4 : 0.1),
  );
  return [b, ...same];
}

/** Prise à jouer ; `turn` alterne entre prises équivalentes, pour ne pas répéter le même son. */
export function chooseTake(takes: readonly FluteTake[], n: NoteRequest, turn = 0): FluteTake | undefined {
  const list = equivalentTakes(takes, n);
  return list[turn % Math.max(1, list.length)];
}

/**
 * Éclaircissement (dB, harmoniques par rapport à la fondamentale) d'une prise jouée loin de ce qui a
 * été enregistré. Les pentes sont celles mesurées entre les vraies prises (`flute_library.py`) :
 *  - nuance intermédiaire : +3,2 dB par cran de 24, moins dans l'aigu. C'est une simulation, annoncée
 *    comme telle dans le diagnostic ;
 *  - transposition : en montant, une flûte s'adoucit de 2 dB (grave) à 1,2 dB par demi-ton ; transposer une
 *    prise garde au contraire son timbre, d'où une marche à chaque changement de prise.
 */
export function brightnessTilt(t: FluteTake, midi: number, velocity: number): { dynamic: number; pitch: number } {
  const slope = dynamicSlope(midi);
  const gap = velocity - t.velocity;
  return {
    dynamic: isSimulated(t, velocity) ? Math.max(-6, Math.min(6, (slope * gap) / 24)) : 0,
    pitch: (t.midi - midi) * Math.max(1.2, Math.min(2.1, 1.2 + 0.06 * (76 - midi))),
  };
}

/** Éclaircissement (dB) par cran de nuance (24 de force MIDI). */
const dynamicSlope = (midi: number) => Math.max(0.4, 3.2 - (4.5 * (midi - 78)) / 18);

/** Un son enflé de `db` par le phrasé s'éclaircit aussi, comme entre deux nuances (24 de force = 8,4 dB). */
export const phraseTilt = (midi: number, db: number) => (dynamicSlope(midi) * db) / 8.4;

/** Coude du filtre d'éclaircissement, en multiples de la fondamentale. */
export const TILT_CORNER = 2;

/**
 * Changement de volume (dB) qu'entraîne cet éclaircissement, pour le compenser : l'éclaircissement
 * change le timbre, jamais la nuance. `energies` : énergie des harmoniques 1, 2, 3… de la prise.
 */
export function tiltLoudness(energies: ArrayLike<number>, tilt: number): number {
  // réponse du filtre « highshelf » du navigateur (pente 1)
  const A = Math.pow(10, tilt / 40);
  let before = 0;
  let after = 0;
  for (let i = 0; i < energies.length; i++) {
    const w2 = ((i + 1) / TILT_CORNER) ** 2;
    const damp = 2 * A * w2;
    before += energies[i];
    after += (energies[i] * A * A * ((1 - A * w2) ** 2 + damp)) / ((A - w2) ** 2 + damp);
  }
  return before > 0 ? 10 * Math.log10(after / before) : 0;
}

/** En deçà de cet écart de force, la prise est jouée telle quelle. */
export const SAME_DYNAMIC = 6;

/** Nuance demandée trop loin de celle de la prise : elle est simulée, et annoncée comme telle. */
export const isSimulated = (t: FluteTake, velocity: number) => Math.abs(velocity - t.velocity) >= SAME_DYNAMIC;

/** Vitesse de lecture : hauteur voulue et justesse de la prise corrigée. */
export function playbackRate(t: FluteTake, midi: number): number {
  return Math.pow(2, (midi - t.midi - t.cents / 100) / 12);
}

export function describeTake(t: FluteTake): string {
  const kind = t.kind === "detachee" ? "détachée" : t.kind === "vibrato" ? "tenue vibrée" : "tenue droite";
  return `${t.bank === "vsco" ? "VSCO" : "Philharmonia"} ${midiToName(t.midi)} ${t.dynamic} ${kind} prise ${t.take}`;
}

// --- Ce que la banque contient vraiment (« Ma flûte », tests, rapport) ---------------------------

export interface BankSummary {
  takes: number;
  /** Hauteurs réellement enregistrées. */
  recorded: number[];
  /** Notes de la tessiture jouées par une prise voisine transposée. */
  transposed: number[];
  /** Notes qu'aucune prise ne peut jouer. */
  missing: number[];
  /** Nuances enregistrées des notes tenues et des notes détachées, de la plus douce à la plus forte. */
  heldDynamics: string[];
  shortDynamics: string[];
  vibrato: boolean;
}

/** Tessiture jouée par l'application : Si3–Ré7. */
export const RANGE = { low: 59, high: 98 };

export function bankSummary(takes: readonly FluteTake[]): BankSummary {
  const native = new Set(takes.map((t) => t.midi));
  const all = Array.from({ length: RANGE.high - RANGE.low + 1 }, (_, i) => RANGE.low + i);
  const near = (m: number) => takes.some((t) => Math.abs(t.midi - m) <= MAX_SHIFT);
  const dynamics = (list: FluteTake[]) => [...new Map(list.sort((a, b) => a.velocity - b.velocity).map((t) => [t.dynamic, 1])).keys()];
  return {
    takes: takes.length,
    recorded: all.filter((m) => native.has(m)),
    transposed: all.filter((m) => !native.has(m) && near(m)),
    missing: all.filter((m) => !near(m)),
    heldDynamics: dynamics(takes.filter((t) => t.kind !== "detachee")),
    shortDynamics: dynamics(takes.filter((t) => t.kind === "detachee")),
    vibrato: takes.some((t) => t.kind === "vibrato"),
  };
}

/** Jeux demandés par une partition, pour le tableau de couverture. */
export const COVERAGE_STYLES = [
  { label: "tenue", sounding: 2.5, staccato: false, slurredIn: false },
  { label: "liée", sounding: 0.6, staccato: false, slurredIn: true },
  { label: "détachée", sounding: 0.2, staccato: true, slurredIn: false },
] as const;
export const COVERAGE_DYNAMICS = [
  { label: "p", velocity: 60 },
  { label: "mp", velocity: 74 },
  { label: "mf", velocity: 86 },
  { label: "f", velocity: 102 },
] as const;

export interface CoverageCell {
  style: string;
  dynamic: string;
  take?: FluteTake;
  /** Demi-tons de transposition. */
  shift: number;
  /** La nuance n'a pas été enregistrée ainsi : volume et brillance sont ajustés. */
  simulated: boolean;
  /** Note détachée jouée par une prise tenue, faute de détachée à cette hauteur. */
  replaced: boolean;
}

/** Prise jouée pour chaque demi-ton, jeu et nuance : rien n'est remplacé sans que ce soit dit. */
export function coverage(takes: readonly FluteTake[]): { midi: number; cells: CoverageCell[] }[] {
  return Array.from({ length: RANGE.high - RANGE.low + 1 }, (_, i) => {
    const midi = RANGE.low + i;
    const cells = COVERAGE_STYLES.flatMap((s) =>
      COVERAGE_DYNAMICS.map((d): CoverageCell => {
        const take = chooseTake(takes, { midi, velocity: d.velocity, ...s });
        return { style: s.label, dynamic: d.label, take, shift: take ? midi - take.midi : 0, simulated: take !== undefined && isSimulated(take, d.velocity), replaced: s.staccato && take !== undefined && take.kind !== "detachee" };
      }),
    );
    return { midi, cells };
  });
}
