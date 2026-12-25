/**
 * Chargement et mémoire des prises : chaque prise est lue à la demande (cache hors ligne du service
 * worker, fichiers de l'application ou import de l'utilisateur), décodée une seule fois et gardée tant
 * que la mémoire le permet. Rien n'est chargé à l'ouverture de l'application.
 */
import { type FluteTake, type VscoRow, vscoTakes } from "./fluteLibrary";
import { philharmoniaTakes, readPhilharmoniaTake } from "./philharmonia";
import { measureTake } from "./takeAnalysis";

export interface LoadedTake {
  take: FluteTake;
  buffer: AudioBuffer;
  /** Début du son dans l'enregistrement (s) et gain d'égalisation. */
  onset: number;
  gain: number;
}

/** Mémoire de son décodé au-delà de laquelle les prises inutilisées sont libérées. */
export const MEMORY_LIMIT = 96 * 1024 * 1024;
const PARALLEL = 6;

export const vscoDir = (baseUrl = import.meta.env.BASE_URL) => `${baseUrl}samples/flute-vsco/`;

export async function vscoRows(baseUrl?: string): Promise<VscoRow[]> {
  const res = await fetch(`${vscoDir(baseUrl)}library.json`);
  if (!res.ok) throw new Error("Banque de flûte introuvable.");
  return (await res.json()) as VscoRow[];
}

const bytesOf = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;

export class TakeStore {
  private loaded = new Map<string, LoadedTake>();
  private pending = new Map<string, Promise<LoadedTake | null>>();

  constructor(
    readonly takes: FluteTake[],
    private readonly ctx: BaseAudioContext,
    private readonly baseUrl: string = import.meta.env.BASE_URL,
  ) {}

  static async open(ctx: BaseAudioContext, baseUrl?: string): Promise<TakeStore> {
    const [rows, imported] = await Promise.all([vscoRows(baseUrl), philharmoniaTakes()]);
    return new TakeStore([...vscoTakes(rows), ...imported], ctx, baseUrl);
  }

  get available(): FluteTake[] {
    return [...this.loaded.values()].map((l) => l.take);
  }

  get(id: string): LoadedTake | undefined {
    const l = this.loaded.get(id);
    if (l) {
      // la plus récemment jouée passe en dernier : les premières seront libérées d'abord
      this.loaded.delete(id);
      this.loaded.set(id, l);
    }
    return l;
  }

  /** Charge une prise ; null si elle est introuvable (hors ligne) ou illisible. */
  load(take: FluteTake): Promise<LoadedTake | null> {
    const ready = this.get(take.id);
    if (ready) return Promise.resolve(ready);
    let p = this.pending.get(take.id);
    if (!p) {
      p = this.read(take)
        .catch(() => null)
        .then((l) => {
          this.pending.delete(take.id);
          if (l) this.loaded.set(take.id, l);
          return l;
        });
      this.pending.set(take.id, p);
    }
    return p;
  }

  /** Charge les prises d'un morceau, quelques-unes à la fois ; renvoie le nombre d'échecs. */
  async loadAll(takes: FluteTake[], onProgress?: (done: number, total: number) => void): Promise<number> {
    const queue = [...takes];
    let done = 0;
    let failed = 0;
    onProgress?.(0, takes.length);
    const work = async () => {
      for (let t = queue.shift(); t; t = queue.shift()) {
        if (!(await this.load(t))) failed++;
        onProgress?.(++done, takes.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, takes.length) }, work));
    this.trim(new Set(takes.map((t) => t.id)));
    return failed;
  }

  /** Libère les prises les moins récentes, sauf celles du morceau en cours. */
  private trim(keep: Set<string>): void {
    let total = 0;
    for (const l of this.loaded.values()) total += bytesOf(l.buffer);
    for (const [id, l] of this.loaded) {
      if (total <= MEMORY_LIMIT) return;
      if (keep.has(id)) continue;
      this.loaded.delete(id);
      total -= bytesOf(l.buffer);
    }
  }

  private async read(take: FluteTake): Promise<LoadedTake | null> {
    if (take.bank === "vsco") {
      const res = await fetch(vscoDir(this.baseUrl) + take.id);
      if (!res.ok) return null;
      return { take, buffer: await this.ctx.decodeAudioData(await res.arrayBuffer()), onset: 0.01, gain: 1 };
    }
    const data = await readPhilharmoniaTake(take.id);
    if (!data) return null;
    const buffer = await this.ctx.decodeAudioData(data);
    const m = measureTake(buffer.getChannelData(0), buffer.sampleRate, take.midi);
    if (!m) return null;
    return { take: { ...take, ready: m.ready, end: m.end, cents: m.cents }, buffer, onset: m.onset, gain: m.gain };
  }
}
