import { PitchDetector } from "pitchy";
import { freqToMidi } from "./notes";

/**
 * « Ma flûte » : l'application apprend le son de VOTRE flûte. Vous jouez quelques notes tenues ;
 * chaque prise est vérifiée (justesse, durée, volume), nettoyée puis gardée sur l'appareil
 * (IndexedDB, jamais envoyée). « Écouter » rejoue ensuite les partitions avec ces notes,
 * transposées de 2 demi-tons au plus ; au-delà, la flûte de référence joue la note.
 */

/**
 * Notes à enregistrer : une tous les 3 à 5 demi-tons, comme la flûte de référence (Do4 → Do7) ;
 * à ±2 demi-tons, elles couvrent toute la tessiture (Si♭3 → Ré7).
 */
export const TARGET_NOTES = [60, 64, 69, 72, 76, 81, 84, 88, 93, 96] as const;

// AMÉLIORATION #3 — plafond de transposition.
/** Une note de votre flûte est utilisée jusqu'à 2 demi-tons autour d'elle, pas plus. */
export const MY_FLUTE_REACH = 2;

/** Notes à enregistrer pour jouer une partition entièrement avec votre flûte. */
export interface MissingNote {
  /** Note à enregistrer (une de `TARGET_NOTES`), ou null si aucune ne couvre ces hauteurs. */
  target: number | null;
  /** Hauteurs de la partition qu'elle couvrirait. */
  pitches: number[];
}

/**
 * AMÉLIORATION #3 — rapport « notes manquantes » : hauteurs de la partition sans note de votre
 * flûte à ±2 demi-tons, regroupées par note à enregistrer (la plus proche).
 */
export function missingNotes(pitches: Iterable<number>, recorded: readonly number[]): MissingNote[] {
  const groups = new Map<number | null, Set<number>>();
  for (const p of new Set(pitches)) {
    if (recorded.some((r) => Math.abs(r - p) <= MY_FLUTE_REACH)) continue;
    let target: number | null = null;
    for (const t of TARGET_NOTES) {
      if (Math.abs(t - p) <= MY_FLUTE_REACH && (target === null || Math.abs(t - p) < Math.abs(target - p))) target = t;
    }
    const set = groups.get(target) ?? new Set<number>();
    set.add(p);
    groups.set(target, set);
  }
  return [...groups]
    .map(([target, set]) => ({ target, pitches: [...set].sort((a, b) => a - b) }))
    .sort((a, b) => (a.target ?? 999) - (b.target ?? 999));
}

export const TAKE_SECONDS = 5;
const MAX_KEEP_SECONDS = 6;
const TARGET_RMS = 0.12;

/**
 * Saturation au micro : le son brut (avant égalisation du volume) touche le maximum. On compte les
 * échantillons à ≥ 0,99 dans la partie gardée ; au-delà de quelques-uns, le son est écrêté — ce que
 * l'égalisation ne répare pas.
 */
export const CLIP_LEVEL = 0.99;
export const CLIP_MIN_SAMPLES = 4;

export function countClipped(data: ArrayLike<number>, from = 0, to = data.length): number {
  let n = 0;
  for (let i = from; i < to; i++) if (Math.abs(data[i]) >= CLIP_LEVEL) n++;
  return n;
}

/** Bruit de fond (relatif à la note) au-delà duquel un souffle risque de s'entendre. */
export const NOISE_WARNING_DB = -40;

export const CLIPPED_MESSAGE = "⚠️ Son saturé : éloignez-vous un peu du micro ou jouez moins fort, puis recommencez.";

export interface TakeAnalysis {
  ok: boolean;
  /** Message à afficher (ce qui ne va pas, ou « Parfait »). */
  message: string;
  /** Écart de justesse moyen, en cents (+ = trop haut). */
  cents: number | null;
  /** Durée tenue exploitable, en secondes. */
  heldSeconds: number;
  /** Prise nettoyée (attaque calée au début, volume égalisé, fondu final), si `ok`. */
  pcm?: Float32Array;
  /** Son brut saturé au micro (gardé, mais signalé). */
  clipped?: boolean;
  /** Gain d'égalisation appliqué (dB) : il amplifie aussi le bruit de fond du micro. */
  gainDb?: number;
  /** Bruit de fond avant l'attaque, relatif à la note (dB, négatif) ; absent si pas assez de silence. */
  noiseDb?: number;
}

/**
 * Analyse une prise : début du son, partie tenue à la bonne hauteur, justesse, volume.
 * Pure (aucun accès audio) : testée avec des sons synthétiques.
 */
export function analyseTake(data: Float32Array, sampleRate: number, targetMidi: number): TakeAnalysis {
  const win = 2048;
  const hop = 1024;
  const detector = PitchDetector.forFloat32Array(win);
  const frames: { start: number; rms: number; midi: number | null }[] = [];
  for (let i = 0; i + win <= data.length; i += hop) {
    const frame = data.subarray(i, i + win);
    let sum = 0;
    for (let k = 0; k < frame.length; k++) sum += frame[k] * frame[k];
    const rms = Math.sqrt(sum / win);
    const [freq, clarity] = detector.findPitch(frame, sampleRate);
    frames.push({ start: i, rms, midi: freq > 0 && clarity > 0.85 ? freqToMidi(freq) : null });
  }
  const loudest = frames.reduce((m, f) => Math.max(m, f.rms), 0);
  if (loudest < 0.01) {
    return { ok: false, message: "Je n'entends presque rien : rapprochez la flûte du micro et soufflez franchement.", cents: null, heldSeconds: 0 };
  }

  // Trames « justes » : au bon volume et à moins d'un demi-ton de la note demandée.
  const good = frames.map((f) => f.rms > loudest * 0.25 && f.midi !== null && Math.abs(f.midi - targetMidi) < 0.5);
  // Plus longue suite de trames justes (tolère une trame isolée ratée).
  let bestStart = -1;
  let bestLen = 0;
  for (let i = 0; i < good.length; i++) {
    if (!good[i]) continue;
    let j = i;
    let misses = 0;
    while (j + 1 < good.length && (good[j + 1] || (misses++ < 1 && j + 2 < good.length && good[j + 2]))) j++;
    if (j - i + 1 > bestLen) {
      bestLen = j - i + 1;
      bestStart = i;
    }
    i = j;
  }
  const heldSeconds = (bestLen * hop) / sampleRate;

  if (bestLen === 0) {
    const heard = frames.filter((f) => f.midi !== null && f.rms > loudest * 0.25).map((f) => f.midi as number);
    if (heard.length) {
      const median = [...heard].sort((a, b) => a - b)[heard.length >> 1];
      const diff = Math.round(median - targetMidi);
      const way = diff > 0 ? "trop haut" : "trop bas";
      const octave = Math.abs(diff) === 12 ? " (une octave)" : ` (${Math.abs(diff)} demi-ton${Math.abs(diff) > 1 ? "s" : ""})`;
      return { ok: false, message: `Ce n'est pas la bonne note : ${way}${octave}. Vérifiez le doigté.`, cents: null, heldSeconds: 0 };
    }
    return { ok: false, message: "Son trop soufflé ou instable : je n'arrive pas à reconnaître la note.", cents: null, heldSeconds: 0 };
  }

  const held = frames.slice(bestStart, bestStart + bestLen).filter((f) => f.midi !== null);
  const cents = Math.round((held.reduce((s, f) => s + (f.midi as number), 0) / held.length - targetMidi) * 100);
  if (heldSeconds < 1.5) {
    return { ok: false, message: `Note tenue trop courte (${heldSeconds.toFixed(1)} s) : tenez-la au moins 2 secondes.`, cents, heldSeconds };
  }
  if (Math.abs(cents) > 30) {
    return { ok: false, message: `Note ${cents > 0 ? "trop haute" : "trop basse"} de ${Math.abs(cents)} cents : ajustez puis recommencez.`, cents, heldSeconds };
  }

  // Prise nettoyée : de l'attaque (un peu avant la partie juste) jusqu'à la fin de la tenue.
  const onsetFrame = Math.max(0, frames.findIndex((f) => f.rms > loudest * 0.1));
  const from = Math.max(0, Math.min(frames[onsetFrame].start, frames[bestStart].start) - Math.floor(0.01 * sampleRate));
  const to = Math.min(data.length, frames[bestStart + bestLen - 1].start + win, from + Math.floor(MAX_KEEP_SECONDS * sampleRate));
  const clipped = countClipped(data, from, to) >= CLIP_MIN_SAMPLES;
  const pcm = data.slice(from, to);
  const body = pcm.subarray(Math.min(pcm.length - 1, Math.floor(0.3 * sampleRate)));
  let sum = 0;
  for (let k = 0; k < body.length; k++) sum += body[k] * body[k];
  const rawRms = Math.max(Math.sqrt(sum / Math.max(1, body.length)), 1e-6);
  const gain = TARGET_RMS / rawRms;
  const gainDb = Math.round(20 * Math.log10(gain) * 10) / 10;
  // Bruit de fond : trames avant l'attaque (hors les deux dernières, déjà dans l'attaque), médiane.
  const quiet = frames.slice(0, Math.max(0, onsetFrame - 2)).map((f) => f.rms).sort((a, b) => a - b);
  const noiseDb = quiet.length >= 3 ? Math.round(20 * Math.log10(Math.max(quiet[quiet.length >> 1], 1e-7) / rawRms) * 10) / 10 : undefined;
  const fade = Math.min(pcm.length, Math.floor(0.3 * sampleRate));
  for (let k = 0; k < pcm.length; k++) {
    const f = k >= pcm.length - fade ? (pcm.length - k) / fade : 1;
    pcm[k] = Math.max(-0.98, Math.min(0.98, pcm[k] * gain * f));
  }
  const tuning = Math.abs(cents) <= 10 ? "Parfait, note juste !" : `Bien : légèrement ${cents > 0 ? "haute" : "basse"} (${Math.abs(cents)} cents), corrigé à la lecture.`;
  const noisy = noiseDb !== undefined && noiseDb > NOISE_WARNING_DB;
  const message = clipped
    ? `${CLIPPED_MESSAGE} (${tuning})`
    : noisy
      ? `⚠️ Souffle de fond audible (${noiseDb} dB sous la note) : jouez plus fort ou rapprochez-vous un peu du micro, puis recommencez. (${tuning})`
      : tuning;
  return { ok: true, message, cents, heldSeconds, pcm, clipped, gainDb, noiseDb };
}

// --- Stockage sur l'appareil ------------------------------------------------

// AMÉLIORATION #4 — plusieurs prises par note : 3 nuances × 2 prises.
export type Dynamic = "p" | "mf" | "f";
export const DYNAMICS: readonly Dynamic[] = ["p", "mf", "f"];
export const TAKES_PER_DYNAMIC = 2;

export interface StoredTake {
  midi: number;
  /** AMÉLIORATION #4 — nuance de la prise ; absente (anciennes prises) = mf. */
  dynamic?: Dynamic;
  /** AMÉLIORATION #4 — numéro de prise (1 ou 2) ; absent = 1. */
  slot?: number;
  sampleRate: number;
  pcm: Float32Array;
  /** Écart de justesse mesuré : corrigé à la lecture. */
  cents: number;
  recordedAt: number;
  /** Son saturé au micro à l'enregistrement (absent = non, ou prise antérieure à la mesure). */
  clipped?: boolean;
  /** Gain d'égalisation appliqué à l'enregistrement (dB) et bruit de fond relatif (dB) ; absents = prise antérieure. */
  gainDb?: number;
  noiseDb?: number;
}

export const takeDynamic = (t: StoredTake): Dynamic => t.dynamic ?? "mf";
export const takeSlot = (t: StoredTake): number => t.slot ?? 1;
/** Identifiant d'une case de la grille (note × nuance × prise). */
export const takeId = (midi: number, dynamic: Dynamic = "mf", slot = 1): string => `${midi}-${dynamic}-${slot}`;

const DB_NAME = "flute-ma-flute";
/** Version 1 : une prise par note (clé = hauteur). Version 2 : une prise par case (clé = id). */
const OLD_STORE = "takes";
const STORE = "prises";

/** AMÉLIORATION #4 — une prise de l'ancien stockage devient « mf, prise 1 ». */
export function upgradeTake(old: StoredTake): StoredTake & { id: string } {
  const take = { ...old, dynamic: takeDynamic(old), slot: takeSlot(old) };
  return { ...take, id: takeId(take.midi, take.dynamic, take.slot) };
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 2);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      const store = db.createObjectStore(STORE, { keyPath: "id" });
      // AMÉLIORATION #4 — reprise des prises enregistrées avant (version 1), dans la même transaction
      if (e.oldVersion >= 1 && db.objectStoreNames.contains(OLD_STORE)) {
        const old = req.transaction!.objectStore(OLD_STORE).getAll();
        old.onsuccess = () => {
          for (const take of old.result as StoredTake[]) store.put(upgradeTake(take));
          db.deleteObjectStore(OLD_STORE);
        };
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Stockage local indisponible."));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("Erreur du stockage local."));
    });
  } finally {
    db.close();
  }
}

export async function listTakes(): Promise<StoredTake[]> {
  try {
    return (await run<StoredTake[]>("readonly", (s) => s.getAll()))
      .map((t) => ({ ...t, dynamic: takeDynamic(t), slot: takeSlot(t) }))
      .sort((a, b) => a.midi - b.midi || DYNAMICS.indexOf(takeDynamic(a)) - DYNAMICS.indexOf(takeDynamic(b)) || takeSlot(a) - takeSlot(b));
  } catch {
    return [];
  }
}

export async function saveTake(take: StoredTake): Promise<void> {
  await run("readwrite", (s) => s.put(upgradeTake(take)));
}

export async function deleteTake(midi: number, dynamic: Dynamic = "mf", slot = 1): Promise<void> {
  await run("readwrite", (s) => s.delete(takeId(midi, dynamic, slot)));
}

// --- Sauvegarde (fichier gardé par l'utilisateur, jamais envoyé) -----------------

/** Une note de « Ma flûte » dans un fichier de sauvegarde : son en 16 bits, encodé en base64. */
export interface BackupTake {
  midi: number;
  /** AMÉLIORATION #4 — depuis la sauvegarde v3 ; absents = mf, prise 1. */
  dynamic?: Dynamic;
  slot?: number;
  sampleRate: number;
  cents: number;
  recordedAt: number;
  pcm16: string;
  clipped?: boolean;
  gainDb?: number;
  noiseDb?: number;
}

export function encodeTake(take: StoredTake): BackupTake {
  const pcm = new Float32Array(take.pcm);
  const ints = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) ints[i] = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767);
  const bytes = new Uint8Array(ints.buffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { midi: take.midi, dynamic: takeDynamic(take), slot: takeSlot(take), sampleRate: take.sampleRate, cents: take.cents, recordedAt: take.recordedAt, pcm16: btoa(bin), ...(take.clipped ? { clipped: true } : {}), ...(take.gainDb !== undefined ? { gainDb: take.gainDb } : {}), ...(take.noiseDb !== undefined ? { noiseDb: take.noiseDb } : {}) };
}

/** Relit une note sauvegardée ; null si elle est abîmée ou n'est pas une note à enregistrer. */
export function decodeTake(t: unknown): StoredTake | null {
  const b = t as Partial<BackupTake> | null;
  if (
    !b ||
    !(TARGET_NOTES as readonly number[]).includes(Number(b.midi)) ||
    !(Number(b.sampleRate) >= 8000 && Number(b.sampleRate) <= 192000) ||
    typeof b.pcm16 !== "string" ||
    (b.dynamic !== undefined && !DYNAMICS.includes(b.dynamic)) ||
    (b.slot !== undefined && !(Number.isInteger(b.slot) && b.slot >= 1 && b.slot <= TAKES_PER_DYNAMIC))
  ) {
    return null;
  }
  let bin: string;
  try {
    bin = atob(b.pcm16);
  } catch {
    return null;
  }
  if (bin.length < 2 || bin.length % 2) return null;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ints = new Int16Array(bytes.buffer);
  const pcm = new Float32Array(ints.length);
  for (let i = 0; i < ints.length; i++) pcm[i] = ints[i] / 32767;
  return {
    midi: Number(b.midi),
    dynamic: b.dynamic ?? "mf",
    slot: b.slot ?? 1,
    sampleRate: Number(b.sampleRate),
    pcm,
    cents: Number.isFinite(Number(b.cents)) ? Number(b.cents) : 0,
    recordedAt: Number(b.recordedAt) || Date.now(),
    ...(b.clipped === true ? { clipped: true } : {}),
    ...(Number.isFinite(b.gainDb) ? { gainDb: Number(b.gainDb) } : {}),
    ...(Number.isFinite(b.noiseDb) ? { noiseDb: Number(b.noiseDb) } : {}),
  };
}

// --- Préférence : jouer avec ma flûte ----------------------------------------

const PREF = "flute-partitions:ma-flute";

export function isMyFluteEnabled(): boolean {
  try {
    return localStorage.getItem(PREF) !== "non";
  } catch {
    return true;
  }
}

export function setMyFluteEnabled(on: boolean): void {
  try {
    localStorage.setItem(PREF, on ? "oui" : "non");
  } catch {
    // préférence non mémorisée
  }
}

// --- Vibrato de synthèse : réglage par note (AMÉLIORATION #2) ---------------------

const NO_VIBRATO_PREF = "flute-partitions:vibrato-synthese-non";

/**
 * Notes de « Ma flûte » jouées SANS vibrato de synthèse (par défaut : avec). Réglage manuel sur
 * chaque carte de note ; gardé sur l'appareil et dans la sauvegarde.
 */
export function synthVibratoOff(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(NO_VIBRATO_PREF) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((m): m is number => Number.isInteger(m)) : [];
  } catch {
    return [];
  }
}

export function setSynthVibratoOff(notes: number[]): void {
  try {
    localStorage.setItem(NO_VIBRATO_PREF, JSON.stringify([...new Set(notes)].sort((a, b) => a - b)));
  } catch {
    // préférence non mémorisée
  }
}

export function setSynthVibrato(midi: number, on: boolean): void {
  const off = new Set(synthVibratoOff());
  if (on) off.delete(midi);
  else off.add(midi);
  setSynthVibratoOff([...off]);
}

// --- Enregistrement au micro --------------------------------------------------

/**
 * Enregistre `seconds` secondes au micro, sans traitement (pas d'annulation d'écho ni de
 * réduction de bruit, qui abîment le timbre). `onLevel` reçoit le volume pour l'afficher.
 */
export async function recordTake(seconds: number, onLevel?: (level: number) => void): Promise<{ data: Float32Array; sampleRate: number }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const ctx = new AudioContext();
  try {
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const total = Math.floor(seconds * ctx.sampleRate);
    const data = new Float32Array(total);
    let filled = 0;
    await new Promise<void>((resolve) => {
      proc.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        const n = Math.min(input.length, total - filled);
        data.set(input.subarray(0, n), filled);
        filled += n;
        if (onLevel) {
          let sum = 0;
          for (let k = 0; k < input.length; k++) sum += input[k] * input[k];
          onLevel(Math.sqrt(sum / input.length));
        }
        if (filled >= total) resolve();
      };
      source.connect(proc);
      proc.connect(ctx.destination); // nécessaire pour que le traitement tourne (sortie silencieuse)
    });
    proc.disconnect();
    source.disconnect();
    return { data, sampleRate: ctx.sampleRate };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  }
}
