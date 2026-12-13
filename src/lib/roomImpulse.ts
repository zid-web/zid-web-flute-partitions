// AMÉLIORATION #1 — réverbération à convolution : réponse de salle importée par l'utilisateur.

/**
 * « Salle » : réponse impulsionnelle (fichier .wav d'une vraie salle) importée par l'utilisateur,
 * gardée sur l'appareil (IndexedDB, jamais envoyée) et incluse dans la sauvegarde 💾 (version 3).
 * Sans fichier, la flûte utilise une salle calculée par l'application (secours algorithmique).
 */

/**
 * Bibliothèque OpenAIR (université d'York) : réponses de vraies salles, sous licences Creative Commons,
 * le plus souvent CC BY (attribution : citer l'auteur). La licence est indiquée sur la page de chaque salle.
 */
export const OPENAIR_LINK = "https://www.openairlib.net/";

/** Part de son réverbéré dans la sortie (25 % wet / 75 % dry). */
export const REVERB_WET = 0.25;
export const REVERB_DRY = 0.75;

/** Taille maximale d'un fichier de salle accepté (une réponse de quelques secondes suffit). */
export const MAX_ROOM_BYTES = 20 * 1024 * 1024;

export interface RoomImpulse {
  name: string;
  /** Fichier audio tel qu'importé (WAV, ou tout format que le navigateur sait lire). */
  data: ArrayBuffer;
  addedAt: number;
}

const DB_NAME = "flute-salle";
const STORE = "salle";
const KEY = "salle";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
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

export async function loadRoomImpulse(): Promise<RoomImpulse | null> {
  try {
    return (await run<RoomImpulse | undefined>("readonly", (s) => s.get(KEY))) ?? null;
  } catch {
    return null;
  }
}

export async function saveRoomImpulse(room: RoomImpulse): Promise<void> {
  await run("readwrite", (s) => s.put(room, KEY));
}

export async function deleteRoomImpulse(): Promise<void> {
  await run("readwrite", (s) => s.delete(KEY));
}

// --- Sauvegarde ---------------------------------------------------------------

export interface BackupRoom {
  name: string;
  addedAt: number;
  /** Fichier encodé en base64. */
  base64: string;
}

export function encodeRoom(room: RoomImpulse): BackupRoom {
  const bytes = new Uint8Array(room.data);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: room.name, addedAt: room.addedAt, base64: btoa(bin) };
}

/** Relit la salle d'une sauvegarde ; null si absente (sauvegardes v1/v2) ou abîmée. */
export function decodeRoom(value: unknown): RoomImpulse | null {
  const b = value as Partial<BackupRoom> | null;
  if (!b || typeof b.base64 !== "string" || typeof b.name !== "string") return null;
  let bin: string;
  try {
    bin = atob(b.base64);
  } catch {
    return null;
  }
  if (bin.length < 44 || bin.length > MAX_ROOM_BYTES) return null;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { name: b.name, data: bytes.buffer, addedAt: Number(b.addedAt) || Date.now() };
}
