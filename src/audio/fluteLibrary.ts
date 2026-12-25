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
  /** Fin de la partie tenue (s) ; au-delà, la note s'éteint. */
  end: number;
  /** Temps d'établissement du son (s). */
  ready: number;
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
  ready: number;
  end: number;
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
        end: r.end,
        ready: r.ready,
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
}

/** Note brève et détachée : on veut une prise détachée, avec sa propre attaque et sa propre fin. */
export function wantsDetached(n: NoteRequest): boolean {
  return !n.slurredIn && (n.sounding <= 0.28 || (n.staccato && n.sounding <= 0.6));
}

/**
 * Coût d'une prise pour une note (0 = idéale) : écart de hauteur, écart de nuance, articulation,
 * durée. Infini si la prise ne peut pas servir.
 */
export function takeCost(t: FluteTake, n: NoteRequest): number {
  const shift = Math.abs(t.midi - n.midi);
  if (shift > MAX_SHIFT) return Infinity;
  let cost = shift * 0.8 + Math.abs(t.velocity - n.velocity) / 12;
  if (wantsDetached(n)) {
    if (t.kind !== "detachee") cost += t.kind === "tenue" ? 1.5 : 2;
  } else {
    if (t.kind === "detachee") {
      // une prise brève ne peut pas tenir une note plus longue qu'elle
      if (n.slurredIn || n.sounding > t.end + 0.1) return Infinity;
      cost += 1;
    }
    // Note longue : vibrato du flûtiste ; note brève : son droit.
    if (t.kind === "tenue") cost += n.sounding >= 1.5 ? 1.2 : n.sounding >= 0.8 ? 0.4 : 0;
    else if (t.kind === "vibrato") cost += n.sounding < 0.8 ? 0.3 : 0;
    // Prise trop courte : il faudrait la prolonger en boucle.
    const usable = t.end - (n.slurredIn ? t.ready + SLUR_SKIP : 0);
    if (usable < n.sounding - 0.05) cost += 1.5;
  }
  // Attaque trop lente pour une note rapide.
  if (!n.slurredIn) cost += Math.min(2, Math.max(0, t.ready - 0.06) / Math.max(0.05, n.sounding));
  return cost;
}

/** Coût d'un changement de flûte. */
const OTHER_FLUTE = 1.2;

/** Entrée liée : on commence dans le son établi, ce délai après `ready`. */
export const SLUR_SKIP = 0.08;

/** Prises équivalentes pour cette note, la meilleure d'abord (même hauteur, même jeu, même nuance). */
export function equivalentTakes(takes: readonly FluteTake[], n: NoteRequest): FluteTake[] {
  let best: FluteTake | undefined;
  let bestCost = Infinity;
  const costs = new Map<FluteTake, number>();
  // Banque importée : elle joue toute la mélodie, pour ne pas changer de flûte d'une note à l'autre ;
  // VSCO ne prend le relais que là où elle fait nettement mieux (longues notes tenues).
  const imported = takes.some((t) => t.bank === "philharmonia");
  for (const t of takes) {
    const c = takeCost(t, n) + (imported && t.bank === "vsco" ? OTHER_FLUTE : 0);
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
    (t) => t !== b && t.bank === b.bank && t.kind === b.kind && t.midi === b.midi && t.velocity === b.velocity && costs.get(t)! <= bestCost + 0.4,
  );
  return [b, ...same];
}

/** Prise à jouer ; `turn` alterne entre prises équivalentes, pour ne pas répéter le même son. */
export function chooseTake(takes: readonly FluteTake[], n: NoteRequest, turn = 0): FluteTake | undefined {
  const list = equivalentTakes(takes, n);
  return list[turn % Math.max(1, list.length)];
}

/** Vitesse de lecture : hauteur voulue et justesse de la prise corrigée. */
export function playbackRate(t: FluteTake, midi: number): number {
  return Math.pow(2, (midi - t.midi - t.cents / 100) / 12);
}

export function describeTake(t: FluteTake): string {
  const kind = t.kind === "detachee" ? "détachée" : t.kind === "vibrato" ? "tenue vibrée" : "tenue droite";
  return `${t.bank === "vsco" ? "VSCO" : "Philharmonia"} ${midiToName(t.midi)} ${t.dynamic} ${kind} prise ${t.take}`;
}
