/**
 * Chargement et mémoire des prises : chaque prise est lue à la demande (cache hors ligne du service
 * worker, fichiers de l'application ou import de l'utilisateur), décodée une seule fois et gardée tant
 * que la mémoire le permet. Rien n'est chargé à l'ouverture de l'application.
 */
import { type Bank, type FluteTake, type VscoRow, vscoTakes } from "./fluteLibrary";
import { philharmoniaTakes, readPhilharmoniaTake } from "./philharmonia";
import { cleanEnd, envelope, evenSpan, fadeEnd, findVibrato, harmonicEnergies, measureTake, TARGET_RMS } from "./takeAnalysis";

export interface LoadedTake {
  take: FluteTake;
  buffer: AudioBuffer;
  /** Gain d'égalisation. */
  gain: number;
  /** Volume toutes les 10 ms, relatif au volume moyen de la prise. */
  levels: Float32Array;
  /** Énergie des harmoniques (deux voies réunies). */
  harmonics: Float32Array;
}

/** Pas des volumes de `LoadedTake.levels` (s). */
export const LEVEL_STEP = 0.01;

/** Mémoire de son décodé au-delà de laquelle les prises inutilisées sont libérées. */
export const MEMORY_LIMIT = 96 * 1024 * 1024;
const PARALLEL = 6;

export const vscoDir = (baseUrl = import.meta.env.BASE_URL) => `${baseUrl}samples/flute-vsco/`;

export async function vscoRows(baseUrl?: string): Promise<VscoRow[]> {
  const res = await fetch(`${vscoDir(baseUrl)}library.json`);
  if (!res.ok) throw new Error("Banque de flûte introuvable.");
  return (await res.json()) as VscoRow[];
}

/** Volume des voies réunies, relatif à `reference`. */
function levelsOf(buffer: AudioBuffer, reference: number): Float32Array {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => envelope(buffer.getChannelData(c), buffer.sampleRate, LEVEL_STEP));
  return channels[0].map((_, i) => Math.sqrt(channels.reduce((sum, e) => sum + e[i] * e[i], 0) / channels.length) / reference);
}

function harmonicsOf(buffer: AudioBuffer, take: FluteTake): Float32Array {
  const hz = 440 * Math.pow(2, (take.midi + take.cents / 100 - 69) / 12);
  const each = Array.from({ length: buffer.numberOfChannels }, (_, c) => harmonicEnergies(buffer.getChannelData(c), buffer.sampleRate, hz, take.ready, Math.max(take.tail, take.ready + 0.05)));
  return each[0].map((_, i) => each.reduce((sum, e) => sum + e[i], 0));
}

const bytesOf = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;

export class TakeStore {
  private loaded = new Map<string, LoadedTake>();
  private pending = new Map<string, Promise<LoadedTake | null>>();

  constructor(
    /** Prises d'une seule banque : on ne change jamais de flûte en route. */
    readonly takes: FluteTake[],
    private readonly ctx: BaseAudioContext,
    private readonly baseUrl: string = import.meta.env.BASE_URL,
  ) {}

  /** Ouvre la banque choisie ; VSCO si la banque importée est vide. */
  static async open(ctx: BaseAudioContext, bank: Bank = "vsco", baseUrl?: string): Promise<TakeStore> {
    const imported = bank === "philharmonia" ? await philharmoniaTakes() : [];
    return new TakeStore(imported.length ? imported : vscoTakes(await vscoRows(baseUrl)), ctx, baseUrl);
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
      const buffer = await this.ctx.decodeAudioData(await res.arrayBuffer());
      return { take, buffer, gain: 1, levels: levelsOf(buffer, TARGET_RMS), harmonics: harmonicsOf(buffer, take) };
    }
    const data = await readPhilharmoniaTake(take.id);
    if (!data) return null;
    const buffer = await this.ctx.decodeAudioData(data);
    const m = measureTake(buffer.getChannelData(0), buffer.sampleRate, take.midi);
    if (!m) return null;
    const attack = m.onset + 0.01 + m.ready;
    const tailEnd = m.onset + m.end;
    const measured = {
      attack,
      ready: attack + 0.03,
      end: tailEnd - 0.02,
      tail: Math.max(attack + 0.02, tailEnd - (take.kind === "detachee" ? 0.03 : Math.min(0.2, m.end * 0.25))),
      tailEnd,
      cents: m.cents,
    };
    const voices = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    const last = Math.min(...voices.map((v) => cleanEnd(v, buffer.sampleRate, tailEnd)));
    for (const v of voices) fadeEnd(v, buffer.sampleRate, last);
    const levels = levelsOf(buffer, TARGET_RMS / m.gain);
    // le nom du fichier ne dit pas si la note est vibrée : on l'écoute
    const x = buffer.getChannelData(0);
    const vibrato = take.kind === "detachee" ? undefined : findVibrato(x, buffer.sampleRate, 440 * Math.pow(2, (take.midi + m.cents / 100 - 69) / 12), measured.ready + 0.02, measured.end - 0.03);
    const kind = take.kind === "detachee" ? take.kind : vibrato ? "vibrato" : "tenue";
    const at = this.takes.findIndex((t) => t.id === take.id);
    if (at >= 0 && this.takes[at].kind !== kind) this.takes[at] = { ...take, kind };
    const exact: FluteTake = { ...take, ...measured, kind, ...(vibrato && { vib: vibrato.peaks }), ...(take.kind === "detachee" && { even: evenSpan(levels, LEVEL_STEP, attack + 0.012, tailEnd - 0.03) }) };
    return { take: exact, buffer, gain: m.gain, levels, harmonics: harmonicsOf(buffer, exact) };
  }
}
