/**
 * Comparaison A / B / C : A = ancien moteur, B = moteur multi-échantillonné, C = enregistrement brut
 * d'une vraie flûte. A et B sont rendus hors temps réel par les mêmes classes que « Écouter ».
 */
import { SampledFlute } from "../lib/sampler";
import type { ScheduledNote } from "../lib/synth";
import type { Bank, VscoRow } from "./fluteLibrary";
import { MultisampledFlute } from "./MultisampledFlute";
import { TakeStore, vscoDir, vscoRows } from "./takeStore";

export const RATE = 44100;

export interface ComparisonCase {
  midi: number;
  velocity: number;
  /** Note détachée brève, sinon tenue. */
  detached: boolean;
}

export const NOTES_TO_COMPARE = [64, 69, 72, 84, 93];
export const DYNAMICS_TO_COMPARE = [
  { label: "piano", velocity: 56 / 127 },
  { label: "mezzo-forte", velocity: 88 / 127 },
  { label: "forte", velocity: 104 / 127 },
];

/** Courte phrase : gamme liée, notes détachées, puis une note tenue. */
export function phrase(velocity: number): ScheduledNote[] {
  const legato = [67, 69, 71, 72, 74, 76, 74, 72];
  const out: ScheduledNote[] = legato.map((midi, i) => ({ midi, start: i * 0.32, duration: 0.32, velocity, slurred: i < legato.length - 1 }));
  let t = legato.length * 0.32;
  for (const midi of [71, 74, 79, 74, 71, 74]) {
    out.push({ midi, start: t, duration: 0.3, velocity, gate: 0.5, slurred: false });
    t += 0.3;
  }
  out.push({ midi: 72, start: t, duration: 1.8, velocity, slurred: false });
  return out;
}

export function caseNotes(c: ComparisonCase): ScheduledNote[] {
  return [{ midi: c.midi, start: 0, duration: c.detached ? 0.4 : 2.4, velocity: c.velocity, slurred: false, ...(c.detached ? { gate: 0.5 } : {}) }];
}

const LEAD = 0.1;
const TAIL = 0.9;

/** Rend des notes avec un moteur, exactement comme « Écouter ». */
export async function render(engine: "A" | "B", notes: ScheduledNote[], bank: Bank = "vsco"): Promise<AudioBuffer> {
  const last = notes[notes.length - 1];
  const ctx = new OfflineAudioContext(2, Math.ceil((LEAD + last.start + last.duration + TAIL) * RATE), RATE);
  if (engine === "A") {
    (await SampledFlute.load(ctx)).schedule(notes, 0, LEAD);
  } else {
    const flute = new MultisampledFlute(await TakeStore.open(ctx, bank), ctx);
    await flute.prepare(notes.map((n) => ({ midi: n.midi, seconds: n.duration, velocity: n.velocity, gate: n.gate, slurred: n.slurred, accent: n.accent })));
    flute.schedule(notes, 0, LEAD);
  }
  return ctx.startRendering();
}

/**
 * Enregistrement brut pour un cas : de préférence une prise que le moteur B n'utilise pas (note
 * enflée, ou deuxième prise détachée). `independent` le dit ; null si cette note n'a pas été
 * enregistrée ainsi. Pur, testé.
 */
export function referenceRow(rows: VscoRow[], c: ComparisonCase): { row: VscoRow; independent: boolean } | null {
  const of = (kind: VscoRow["kind"]) => rows.filter((r) => r.kind === kind && r.midi === c.midi).sort((a, b) => a.layer - b.layer || b.take - a.take);
  const soft = c.velocity * 127 < 66;
  const loud = c.velocity * 127 > 94;
  if (c.detached) {
    const list = of("stac");
    if (!list.length) return null;
    const layers = [...new Set(list.map((r) => r.layer))];
    const layer = layers[soft ? 0 : loud ? layers.length - 1 : Math.max(0, layers.length - 2)];
    // la prise 1 est celle que joue B : on écoute la prise 2
    return { row: list.find((r) => r.layer === layer)!, independent: true };
  }
  if (!soft && !loud) {
    const swelled = of("expvib")[0];
    return swelled ? { row: swelled, independent: true } : null;
  }
  const straight = of("susNV");
  const row = soft ? straight[0] : straight[straight.length - 1];
  return row ? { row, independent: false } : null;
}

export async function reference(c: ComparisonCase): Promise<{ buffer: AudioBuffer; independent: boolean; file: string } | null> {
  const found = referenceRow(await vscoRows(), c);
  if (!found) return null;
  const ctx = new OfflineAudioContext(2, 1, RATE);
  const res = await fetch(vscoDir() + found.row.file);
  if (!res.ok) throw new Error("Enregistrement de référence indisponible hors ligne.");
  const full = await ctx.decodeAudioData(await res.arrayBuffer());
  // même durée que les notes jouées par A et B
  const length = Math.min(full.length, Math.round((c.detached ? 1 : 2.4) * RATE));
  const buffer = ctx.createBuffer(full.numberOfChannels, length, full.sampleRate);
  for (let ch = 0; ch < full.numberOfChannels; ch++) {
    const data = full.getChannelData(ch).slice(0, length);
    const fade = Math.min(length, Math.round(0.08 * RATE));
    if (length < full.length) for (let i = 0; i < fade; i++) data[length - 1 - i] *= i / fade;
    buffer.copyToChannel(data, ch);
  }
  return { buffer, independent: found.independent, file: found.row.file };
}
