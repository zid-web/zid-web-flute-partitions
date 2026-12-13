import { describe, expect, it } from "vitest";
import { decodeRoom, encodeRoom, REVERB_DRY, REVERB_WET } from "../roomImpulse";
import { parseBackupRoom } from "../userScores";

// AMÉLIORATION #1 — salle importée : sauvegarde et restauration
describe("salle (réponse impulsionnelle)", () => {
  it("25 % wet / 75 % dry", () => {
    expect(REVERB_WET).toBe(0.25);
    expect(REVERB_DRY).toBe(0.75);
  });

  it("se sauvegarde et se restaure à l'identique", () => {
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 37) % 256);
    const room = { name: "eglise.wav", data: bytes.buffer, addedAt: 123 };
    const back = decodeRoom(JSON.parse(JSON.stringify(encodeRoom(room))));
    expect(back?.name).toBe("eglise.wav");
    expect(back?.addedAt).toBe(123);
    expect(new Uint8Array(back!.data)).toEqual(bytes);
  });

  it("sauvegarde ancienne (v2, sans salle) ou abîmée : pas de salle", () => {
    expect(parseBackupRoom(JSON.stringify({ format: "flute-partitions-sauvegarde", version: 2, scores: [], takes: [] }))).toBeNull();
    expect(decodeRoom({ name: "x", base64: "%%%" })).toBeNull();
    expect(decodeRoom(null)).toBeNull();
  });
});
