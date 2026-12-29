/**
 * Prises de flûte du Philharmonia Orchestra, importées par l'utilisateur depuis son propre
 * téléchargement (`all-samples.zip` ou `flute.zip`) : gardées sur l'appareil (IndexedDB), jamais
 * envoyées, ni livrées avec l'application, ni mises dans la sauvegarde — leur licence interdit de les
 * redistribuer comme échantillons.
 */
import JSZip from "jszip";
import type { FluteTake } from "./fluteLibrary";

export const PHILHARMONIA_LINK = "https://philharmonia.co.uk/resources/sound-samples/";

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DYNAMICS: Record<string, [number, string]> = {
  pianissimo: [45, "pp"],
  piano: [56, "p"],
  "mezzo-piano": [67, "mp"],
  "mezzo-forte": [88, "mf"],
  forte: [104, "f"],
  fortissimo: [120, "ff"],
};
/** Durée nominale → tenue médiane mesurée (s) ; la vraie valeur est mesurée au chargement. */
const LENGTHS: Record<string, { end: number; take: number }> = {
  "025": { end: 0.1, take: 1 },
  "05": { end: 0.5, take: 1 },
  "1": { end: 0.82, take: 2 },
  "15": { end: 1.13, take: 3 },
  long: { end: 1.5, take: 4 },
};

/**
 * Lit un nom de fichier (« flute_As4_05_mezzo-forte_normal.mp3 »). null si la prise ne sert pas :
 * phrases, trilles, effets, notes hors de la tessiture de l'application.
 */
export function parsePhilharmoniaName(path: string, bytes = 0): FluteTake | null {
  const m = /(?:^|\/)flute_([A-G])(s?)(\d)_(025|05|1|15|long)_([a-z-]+)_normal\.mp3$/.exec(path);
  if (!m || path.includes("__MACOSX")) return null;
  const [, step, sharp, octave, length, dynamic] = m;
  const strength = DYNAMICS[dynamic];
  const midi = (Number(octave) + 1) * 12 + STEP[step] + (sharp ? 1 : 0);
  if (!strength || midi < 59 || midi > 98) return null;
  return {
    id: path.slice(path.lastIndexOf("/") + 1),
    bank: "philharmonia",
    // à vérifier au chargement (`TakeStore`) : du mp au ff, deux tenues sur trois sont vibrées ; p et pp jamais
    kind: length === "025" ? "detachee" : strength[0] >= 67 ? "vibrato" : "tenue",
    midi,
    velocity: strength[0],
    dynamic: strength[1],
    take: LENGTHS[length].take,
    attack: 0.04,
    ready: 0.06,
    end: 0.04 + LENGTHS[length].end,
    tail: LENGTHS[length].end,
    tailEnd: 0.04 + LENGTHS[length].end,
    cents: 0,
    bytes,
  };
}

/** Entrée d'un zip, lue dans son répertoire central. */
interface ZipEntry {
  name: string;
  method: number;
  size: number;
  offset: number;
}

/**
 * Répertoire d'un zip, sans charger le fichier (la banque complète pèse 250 Mo, seule la flûte sert).
 */
async function zipEntries(file: Blob): Promise<ZipEntry[]> {
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = new DataView(await file.slice(tailAt).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("Ce fichier n'est pas un zip lisible.");
  const size = tail.getUint32(e + 12, true);
  const at = tail.getUint32(e + 16, true);
  const dir = new DataView(await file.slice(at, at + size).arrayBuffer());
  const names = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let p = 0; p + 46 <= dir.byteLength && dir.getUint32(p, true) === 0x02014b50; ) {
    const n = dir.getUint16(p + 28, true);
    out.push({
      name: names.decode(new Uint8Array(dir.buffer, p + 46, n)),
      method: dir.getUint16(p + 10, true),
      size: dir.getUint32(p + 20, true),
      offset: dir.getUint32(p + 42, true),
    });
    p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  return out;
}

async function fluteZip(file: Blob): Promise<Blob> {
  const inner = (await zipEntries(file)).find((e) => /(^|\/)flute\.zip$/i.test(e.name) && !e.name.includes("__MACOSX"));
  if (!inner) return file;
  if (inner.method !== 0) {
    // zip réemballé avec compression : lecture classique
    const data = await (await JSZip.loadAsync(await file.arrayBuffer())).file(inner.name)!.async("arraybuffer");
    return new Blob([data]);
  }
  const head = new DataView(await file.slice(inner.offset, inner.offset + 30).arrayBuffer());
  const start = inner.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  return file.slice(start, start + inner.size);
}

/** Prises utiles d'un zip Philharmonia : nom de fichier → MP3. */
export async function readPhilharmoniaZip(file: Blob, onProgress?: (done: number, total: number) => void): Promise<Map<string, ArrayBuffer>> {
  const zip = await JSZip.loadAsync(await (await fluteZip(file)).arrayBuffer());
  const wanted = Object.keys(zip.files).filter((p) => parsePhilharmoniaName(p));
  if (wanted.length === 0) throw new Error("Aucune prise de flûte trouvée : choisissez « all-samples.zip » ou « flute.zip » du Philharmonia.");
  const out = new Map<string, ArrayBuffer>();
  for (const path of wanted) {
    out.set(path.slice(path.lastIndexOf("/") + 1), await zip.file(path)!.async("arraybuffer"));
    onProgress?.(out.size, wanted.length);
  }
  return out;
}

// --- Stockage sur l'appareil ---------------------------------------------------

const DB_NAME = "flute-philharmonia";
const STORE = "prises";

async function transaction<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Stockage local indisponible."));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req ? req.result : (undefined as T));
      t.onerror = t.onabort = () => reject(t.error ?? new Error("Erreur du stockage local (espace insuffisant ?)."));
    });
  } finally {
    db.close();
  }
}

export async function savePhilharmonia(files: Map<string, ArrayBuffer>): Promise<void> {
  await transaction("readwrite", (s) => {
    s.clear();
    for (const [name, data] of files) s.put(data, name);
  });
}

export function deletePhilharmonia(): Promise<undefined> {
  return transaction("readwrite", (s) => s.clear());
}

export function readPhilharmoniaTake(name: string): Promise<ArrayBuffer | undefined> {
  return transaction<ArrayBuffer | undefined>("readonly", (s) => s.get(name));
}

/** Prises importées sur cet appareil (aucune si le stockage est indisponible). */
export async function philharmoniaTakes(): Promise<FluteTake[]> {
  try {
    const names = await transaction<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
    return names.map((n) => parsePhilharmoniaName(String(n))).filter((t): t is FluteTake => t !== null);
  } catch {
    return [];
  }
}
