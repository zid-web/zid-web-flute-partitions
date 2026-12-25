/**
 * Voix en cours : chaque note programmée est une voix, libérée à la fin de son son. Si trop de voix
 * sonnent ensemble, la plus ancienne s'éteint en douceur (jamais de coupure sèche, donc pas de clic).
 * Seules comptent celles qui se chevauchent : les notes sont programmées plusieurs secondes à l'avance,
 * et un duo rapide en prépare bien plus que la limite sans qu'elles sonnent en même temps.
 */
export interface Voice {
  start: number;
  /** Instant où la voix se tait. */
  end: number;
  /** Éteint la voix à partir de `at`, en `fade` secondes. */
  release(at: number, fade: number): void;
}

export const MAX_VOICES = 64;

export class VoiceManager {
  private voices = new Set<Voice>();

  constructor(private readonly limit = MAX_VOICES) {}

  get count(): number {
    return this.voices.size;
  }

  add(voice: Voice, now: number): void {
    this.voices.add(voice);
    if (this.voices.size <= this.limit) return;
    const together = [...this.voices].filter((v) => v.start <= voice.start && v.end > voice.start);
    if (together.length <= this.limit) return;
    const oldest = together.reduce((a, b) => (b.start < a.start ? b : a));
    oldest.release(Math.max(now, voice.start), 0.05);
    this.voices.delete(oldest);
  }

  ended(voice: Voice): void {
    this.voices.delete(voice);
  }

  releaseAll(now: number, fade: number): void {
    for (const v of this.voices) v.release(now, fade);
    this.voices.clear();
  }
}
