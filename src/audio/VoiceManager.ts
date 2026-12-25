/**
 * Voix en cours : chaque note programmée est une voix, libérée à la fin de son son. Au-delà de la
 * limite, la plus ancienne s'éteint en douceur (jamais de coupure sèche, donc pas de clic).
 */
export interface Voice {
  start: number;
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
    let oldest = voice;
    for (const v of this.voices) if (v.start < oldest.start) oldest = v;
    oldest.release(now, 0.05);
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
