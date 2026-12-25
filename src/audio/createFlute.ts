/**
 * Choix du moteur de flûte et chargement, avec repli annoncé : prises réelles multi-échantillonnées,
 * sinon ancien lecteur d'enregistrements, sinon (rien n'est lisible) synthétiseur de secours.
 */
import { isMyFluteEnabled, listTakes, synthVibratoOff } from "../lib/myFlute";
import { loadRoomImpulse } from "../lib/roomImpulse";
import { type FlutePlayer, SampledFlute } from "../lib/sampler";
import { FluteSynth } from "../lib/synth";
import { MultisampledFlute } from "./MultisampledFlute";
import type { Bank } from "./fluteLibrary";
import { TakeStore, vscoDir } from "./takeStore";

export type Engine = "prises" | "ancien";
const ENGINE_KEY = "flute-partitions:moteur-son";

export function loadEngine(): Engine {
  try {
    return localStorage.getItem(ENGINE_KEY) === "ancien" ? "ancien" : "prises";
  } catch {
    return "prises";
  }
}

export function saveEngine(engine: Engine): void {
  try {
    localStorage.setItem(ENGINE_KEY, engine);
  } catch {
    // préférence non mémorisée
  }
}

const BANK_KEY = "flute-partitions:banque-flute";
/** Banque choisie dans « Ma flûte » : la banque livrée, sauf choix contraire. */
export function loadBank(): Bank {
  try {
    return localStorage.getItem(BANK_KEY) === "philharmonia" ? "philharmonia" : "vsco";
  } catch {
    return "vsco";
  }
}

export function saveBank(bank: Bank): void {
  try {
    localStorage.setItem(BANK_KEY, bank);
  } catch {
    // préférence non mémorisée
  }
}

/** Ancien moteur : dix prises transposées et retouchées. */
export async function createSampledFlute(ctx: AudioContext): Promise<SampledFlute> {
  const [takes, room] = await Promise.all([isMyFluteEnabled() ? listTakes() : Promise.resolve([]), loadRoomImpulse()]);
  return SampledFlute.load(ctx, import.meta.env.BASE_URL, takes, room?.data, synthVibratoOff());
}

export async function createMultisampledFlute(ctx: AudioContext, withMyFlute = true): Promise<MultisampledFlute> {
  const [store, takes, room] = await Promise.all([
    TakeStore.open(ctx, loadBank()),
    withMyFlute && isMyFluteEnabled() ? listTakes() : Promise.resolve([]),
    loadRoomImpulse(),
  ]);
  const mine = takes.length ? await createSampledFlute(ctx) : undefined;
  let impulse: AudioBuffer | undefined;
  if (room) impulse = await ctx.decodeAudioData(room.data.slice(0)).catch(() => undefined);
  return new MultisampledFlute(store, ctx, impulse, mine);
}

export async function createFlute(ctx: AudioContext, engine = loadEngine()): Promise<FlutePlayer> {
  if (engine === "prises") {
    try {
      return await createMultisampledFlute(ctx);
    } catch (e) {
      console.warn("[flûte] Banque de prises indisponible, ancien moteur utilisé.", e);
    }
  }
  return createSampledFlute(ctx).catch(() => new FluteSynth(ctx));
}

/** Ce que l'utilisateur doit savoir quand le son n'est pas celui qu'il a choisi (null : rien). */
export function fallbackNotice(flute: FlutePlayer, engine = loadEngine()): string | null {
  if (flute instanceof FluteSynth) return "⚠️ Enregistrements de flûte illisibles : son de synthèse de secours.";
  if (engine === "prises" && flute instanceof SampledFlute)
    return "⚠️ Nouvelles prises de flûte indisponibles (première écoute hors ligne ?) : ancien moteur utilisé.";
  if (flute instanceof MultisampledFlute && loadBank() === "philharmonia" && flute.bank !== "philharmonia")
    return "⚠️ Banque Philharmonia introuvable sur cet appareil : banque VSCO utilisée.";
  return null;
}

let warmed = false;
/**
 * Application web : après une première écoute, le reste de la banque est mis en cache en arrière-plan,
 * fichier par fichier, pour que tout morceau se joue ensuite hors ligne. Inutile dans l'application de
 * bureau (tout est livré) ; pas en mode économie de données.
 */
export async function cacheLibraryForOffline(ids: string[]): Promise<void> {
  const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
  if (warmed || saveData || !navigator.onLine || !navigator.serviceWorker?.controller) return;
  warmed = true;
  // prises d'une version précédente : mêmes noms, autre préparation
  for (const old of ["flute-prises-v1", "flute-prises-v2"]) void caches.delete(old);
  for (const id of ids) {
    try {
      await (await fetch(vscoDir() + id, { priority: "low" } as RequestInit)).arrayBuffer();
    } catch {
      warmed = false;
      return; // hors ligne : on reprendra à la prochaine écoute
    }
  }
}
