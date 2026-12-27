import { useCallback, useEffect, useRef, useState } from "react";
import {
  analyseTake,
  deleteTake,
  isMyFluteEnabled,
  listTakes,
  recordTake,
  saveTake,
  setMyFluteEnabled,
  setSynthVibrato,
  synthVibratoOff,
  DYNAMICS,
  type Dynamic,
  TAKE_SECONDS,
  TAKES_PER_DYNAMIC,
  takeDynamic,
  takeId,
  takeSlot,
  TARGET_NOTES,
  type StoredTake,
} from "../lib/myFlute";
import { midiToName } from "../lib/notes";
import {
  OPENAIR_LINK,
  deleteRoomImpulse,
  loadRoomImpulse,
  MAX_ROOM_BYTES,
  saveRoomImpulse,
  type RoomImpulse,
} from "../lib/roomImpulse";
import { requestPersistentStorage } from "../lib/userScores";
import { Fingering } from "./Fingering";
import { FluteBank } from "./FluteBank";

const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });

interface Props {
  onBack: () => void;
  /** Sauvegarde (partitions importées + notes) ; renvoie le message à afficher, ou null si annulée. */
  onBackup: () => Promise<string | null>;
  /** Restaure un fichier de sauvegarde ; renvoie le message à afficher. */
  onRestore: (file: File) => Promise<string>;
}

/** « Ma flûte » : enregistrer quelques notes pour que « Écouter » joue avec le son de votre flûte. */
export function MyFlute({ onBack, onBackup, onRestore }: Props) {
  const restoreInput = useRef<HTMLInputElement>(null);
  const [backupMessage, setBackupMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [takes, setTakes] = useState<StoredTake[]>([]);
  // AMÉLIORATION #4 — une case = note × nuance × prise (`id` = takeId)
  const [busy, setBusy] = useState<{ id: string; midi: number; phase: "countdown" | "recording"; count: number } | null>(null);
  const [level, setLevel] = useState(0);
  const [results, setResults] = useState<Record<string, { ok: boolean; text: string } | undefined>>({});
  const [enabled, setEnabled] = useState(isMyFluteEnabled);
  // AMÉLIORATION #2 — notes jouées sans vibrato de synthèse (réglage manuel, défaut : oui)
  const [vibratoOff, setVibratoOff] = useState(() => new Set(synthVibratoOff()));
  const [error, setError] = useState<string | null>(null);
  const playCtx = useRef<AudioContext | null>(null);
  // AMÉLIORATION #1 — salle importée (réponse impulsionnelle)
  const roomInput = useRef<HTMLInputElement>(null);
  const [room, setRoom] = useState<RoomImpulse | null>(null);
  const [roomMessage, setRoomMessage] = useState<{ text: string; error?: boolean } | null>(null);

  const refresh = useCallback(
    () =>
      Promise.all([listTakes().then(setTakes), loadRoomImpulse().then(setRoom)]).then(() => {
        setVibratoOff(new Set(synthVibratoOff()));
      }),
    [],
  );
  useEffect(() => {
    void refresh();
    return () => void playCtx.current?.close();
  }, [refresh]);

  async function record(midi: number, dynamic: Dynamic = "mf", slot = 1) {
    const id = takeId(midi, dynamic, slot);
    setError(null);
    setResults((r) => ({ ...r, [id]: undefined }));
    for (let n = 3; n > 0; n--) {
      setBusy({ id, midi, phase: "countdown", count: n });
      await new Promise((r) => setTimeout(r, 800));
    }
    setBusy({ id, midi, phase: "recording", count: TAKE_SECONDS });
    try {
      const { data, sampleRate } = await recordTake(TAKE_SECONDS, setLevel);
      const a = analyseTake(data, sampleRate, midi);
      if (a.ok && a.pcm) {
        await saveTake({ midi, dynamic, slot, sampleRate, pcm: a.pcm, cents: a.cents ?? 0, recordedAt: Date.now(), clipped: a.clipped, gainDb: a.gainDb, noiseDb: a.noiseDb });
        void requestPersistentStorage();
        await refresh();
      }
      setResults((r) => ({ ...r, [id]: { ok: a.ok && !a.message.startsWith("⚠️"), text: a.message } }));
    } catch (e) {
      setError(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "Accès au micro refusé : autorisez le micro dans les réglages pour enregistrer votre flûte."
          : "Micro indisponible sur cet appareil.",
      );
    } finally {
      setBusy(null);
      setLevel(0);
    }
  }

  function listen(take: StoredTake) {
    const ctx = (playCtx.current ??= new AudioContext());
    void ctx.resume();
    const buffer = ctx.createBuffer(1, take.pcm.length, take.sampleRate);
    buffer.copyToChannel(new Float32Array(take.pcm), 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start();
  }

  async function remove(midi: number, dynamic: Dynamic = "mf", slot = 1) {
    if (!window.confirm(`Supprimer votre enregistrement du ${midiToName(midi)} (${dynamic}, prise ${slot}) ?`)) return;
    await deleteTake(midi, dynamic, slot);
    setResults((r) => ({ ...r, [takeId(midi, dynamic, slot)]: undefined }));
    await refresh();
  }

  // AMÉLIORATION #1 — import d'une réponse de salle : vérifiée (lisible par le navigateur), gardée
  // sur l'appareil, utilisée par « Écouter » à la place de la salle calculée.
  async function importRoom(file: File) {
    setRoomMessage(null);
    if (file.size > MAX_ROOM_BYTES) {
      setRoomMessage({ text: "Fichier trop gros : une réponse de salle de quelques secondes suffit.", error: true });
      return;
    }
    try {
      const data = await file.arrayBuffer();
      const ctx = new OfflineAudioContext(1, 1, 44100);
      const decoded = await ctx.decodeAudioData(data.slice(0));
      if (decoded.duration < 0.1 || decoded.duration > 15) throw new Error("durée");
      await saveRoomImpulse({ name: file.name, data, addedAt: Date.now() });
      void requestPersistentStorage();
      await refresh();
      setRoomMessage({ text: `✅ Salle « ${file.name} » (${decoded.duration.toFixed(1)} s) : utilisée par « Écouter ».` });
    } catch {
      setRoomMessage({ text: "Ce fichier n'est pas une réponse de salle lisible (WAV de 0,1 à 15 s attendu).", error: true });
    }
  }

  // AMÉLIORATION #4 — prises par case ; une note compte dès qu'elle a une prise
  const byId = new Map(takes.map((t) => [takeId(t.midi, takeDynamic(t), takeSlot(t)), t]));
  const recorded = new Set(takes.map((t) => t.midi));

  return (
    <main className="player my-flute">
      <header className="player-bar">
        <button className="ghost" onClick={onBack} disabled={busy !== null}>
          ← Bibliothèque
        </button>
        <div className="player-title">
          <strong>🎙️ Ma flûte</strong>
          <span>
            {recorded.size} / {TARGET_NOTES.length} notes enregistrées · {takes.length} prise{takes.length > 1 ? "s" : ""}
          </span>
        </div>
      </header>

      <section className="my-flute-intro">
        <p>
          Apprenez à l'application le son de <b>votre</b> flûte : jouez chaque note bien tenue, pendant {TAKE_SECONDS}{" "}
          secondes, dans une pièce calme, à 30–50 cm du micro. Ensuite, <b>🔊 Écouter</b> joue toutes les partitions avec
          votre son : chaque note de la partition est jouée à partir de la note enregistrée la plus proche. Plus
          vous enregistrez de notes, plus le son est naturel.
        </p>
        <p className="muted">
          Les enregistrements sont gardés dans l'application, sur cet appareil (ils ne sont envoyés nulle part) : ils
          restent après les mises à jour. Pour les retrouver après une réinstallation ou sur un autre appareil, utilisez{" "}
          <b>💾 Sauvegarder mes notes</b> ci-dessous, puis <b>♻️ Restaurer</b>.
        </p>
        <label className="toggle">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => {
              setEnabled(e.target.checked);
              setMyFluteEnabled(e.target.checked);
            }}
          />
          Utiliser ma flûte pour « Écouter »
        </label>
        {/* AMÉLIORATION #3 — plus de « uniquement ma flûte » : au-delà de ±2 demi-tons, référence */}
        <p className="muted">
          Chaque note de votre flûte sert jusqu'à 2 demi-tons autour d'elle (au-delà, la transposition s'entend) : les
          autres notes sont jouées par la flûte de référence. Le mode diagnostic du lecteur indique les notes à
          enregistrer.
        </p>
        {/* AMÉLIORATION #1 — salle (réverbération à convolution) */}
        <div className="room">
          <p>
            🏛️ <b>Salle</b> :{" "}
            {room ? (
              <>
                « {room.name} »{" "}
                <button
                  className="ghost"
                  disabled={busy !== null}
                  onClick={() => void deleteRoomImpulse().then(refresh).then(() => setRoomMessage(null))}
                >
                  Retirer
                </button>
              </>
            ) : (
              "salle calculée par l'application"
            )}{" "}
            <button className="ghost" disabled={busy !== null} onClick={() => roomInput.current?.click()}>
              📂 Importer une salle (.wav)
            </button>
          </p>
          <p className="muted">
            Une « réponse impulsionnelle » enregistrée dans une vraie salle donne une réverbération naturelle. Vous en
            trouverez sur{" "}
            <a href={OPENAIR_LINK} target="_blank" rel="noreferrer">
              OpenAIR
            </a>{" "}
            (openairlib.net : choisissez une salle de concert ou une église, fichier .wav de 1 à 4 s). Le fichier reste
            sur cet appareil.
          </p>
          <p className="muted room-license">
            Licence : les salles d'OpenAIR sont sous licence Creative Commons, le plus souvent <strong>CC BY</strong>{" "}
            (attribution) — vérifiez la licence indiquée sur la page de la salle et citez son auteur si vous partagez un
            enregistrement fait avec elle.
          </p>
          <input
            ref={roomInput}
            type="file"
            accept="audio/*,.wav"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importRoom(file);
            }}
          />
          {roomMessage && (
            <p className={roomMessage.error ? "message error" : "muted"} role="status">
              {roomMessage.text}
            </p>
          )}
        </div>
        <div className="backup">
          <button
            className="ghost"
            disabled={busy !== null || (takes.length === 0 && !room)}
            title="Enregistrer une copie de vos notes (et de vos partitions importées), à garder en lieu sûr"
            onClick={() => {
              setBackupMessage(null);
              onBackup().then(
                (text) => text && setBackupMessage({ text: `✅ ${text}` }),
                (e: unknown) =>
                  setBackupMessage({ text: `Sauvegarde impossible : ${e instanceof Error ? e.message : String(e)}`, error: true }),
              );
            }}
          >
            💾 Sauvegarder mes notes
          </button>
          <button className="ghost" disabled={busy !== null} onClick={() => restoreInput.current?.click()}>
            ♻️ Restaurer
          </button>
          <input
            ref={restoreInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              onRestore(file).then(
                async (text) => {
                  setBackupMessage({ text });
                  await refresh();
                },
                (err: Error) => setBackupMessage({ text: err.message, error: true }),
              );
            }}
          />
        </div>
        {backupMessage && (
          <p className={backupMessage.error ? "message error" : "muted"} role="status">
            {backupMessage.text}
          </p>
        )}
        {error && <p className="message error">{error}</p>}
      </section>

      <FluteBank />

      <ul className="cards take-list">
        {TARGET_NOTES.map((midi) => {
          const take = byId.get(takeId(midi));
          const result = results[takeId(midi)];
          const mine = busy?.midi === midi;
          const extra = takes.filter((t) => t.midi === midi && !(takeDynamic(t) === "mf" && takeSlot(t) === 1)).length;
          return (
            <li key={midi} className={`card take${recorded.has(midi) ? " done" : ""}`}>
              <div className="take-head">
                <strong className="title">{midiToName(midi)}</strong>
                <span className="take-status">
                  {take ? `✅ enregistrée le ${dateFormat.format(take.recordedAt)}${take.clipped ? " · ⚠️ saturée" : ""}` : recorded.has(midi) ? "✅ autres prises" : "à enregistrer"}
                </span>
              </div>
              <Fingering midi={midi} />
              {mine && busy.phase === "countdown" && <p className="take-live">Préparez-vous… {busy.count}</p>}
              {/* AMÉLIORATION #2 — consigne d'enregistrement quand le vibrato de synthèse est activé */}
              {mine && !vibratoOff.has(midi) && (
                <p className="take-hint">Jouez droit si le vibrato de synthèse est activé (il l'est pour cette note).</p>
              )}
              {mine && busy.phase === "recording" && (
                <div className="take-live" aria-live="polite">
                  🔴 Jouez le {midiToName(midi)}
                  {busy.id !== takeId(midi) ? ` ${busy.id.split("-")[1]}` : ""} et tenez-le…
                  <span className="level-meter" aria-hidden>
                    <span style={{ width: `${Math.min(100, level * 400)}%` }} />
                  </span>
                </div>
              )}
              {result && <p className={result.ok ? "take-result ok" : "take-result bad"}>{result.text}</p>}
              <div className="controls">
                <button className={take ? "" : "primary"} disabled={busy !== null} onClick={() => void record(midi)}>
                  🎙️ {take ? "Recommencer" : "Enregistrer"}
                </button>
                {take && (
                  <>
                    <button disabled={busy !== null} onClick={() => listen(take)}>
                      ▶ Écouter
                    </button>
                    <button className="ghost" disabled={busy !== null} onClick={() => void remove(midi)} aria-label={`Supprimer le ${midiToName(midi)}`}>
                      ✕
                    </button>
                  </>
                )}
              </div>
              {/* AMÉLIORATION #2 — vibrato de synthèse : réglage manuel par note (défaut : oui) */}
              {recorded.has(midi) && (
                <label className="take-vibrato">
                  <input
                    type="checkbox"
                    checked={!vibratoOff.has(midi)}
                    onChange={(e) => {
                      setSynthVibrato(midi, e.target.checked);
                      setVibratoOff(new Set(synthVibratoOff()));
                    }}
                  />{" "}
                  Vibrato de synthèse
                  <span className="muted">
                    {vibratoOff.has(midi)
                      ? " — non : votre vibrato naturel est joué tel quel."
                      : " — oui : vibrato de synthèse superposé ; pour un rendu optimal, enregistrez la note droite."}
                  </span>
                </label>
              )}
              {/* AMÉLIORATION #4 — grille des prises : 3 nuances × 2 prises, à remplir peu à peu */}
              <details className="take-grid">
                <summary>
                  Nuances et prises{extra ? ` (${extra} de plus)` : ""}
                </summary>
                <p className="muted">
                  p = doux, mf = moyen, f = fort. « Écouter » choisit la prise de la nuance écrite et alterne les
                  prises sur les notes répétées.
                </p>
                <table>
                  <tbody>
                    {DYNAMICS.map((dynamic) => (
                      <tr key={dynamic}>
                        <th scope="row">{dynamic}</th>
                        {Array.from({ length: TAKES_PER_DYNAMIC }, (_, k) => k + 1).map((slot) => {
                          const id = takeId(midi, dynamic, slot);
                          const t = byId.get(id);
                          const r = results[id];
                          return (
                            <td key={slot} className={t ? "done" : ""}>
                              <span className="slot-name">prise {slot}</span>
                              {t ? (
                                <>
                                  <button disabled={busy !== null} onClick={() => listen(t)} aria-label={`Écouter ${dynamic} prise ${slot}`}>
                                    ▶
                                  </button>
                                  <button disabled={busy !== null} onClick={() => void record(midi, dynamic, slot)} aria-label={`Recommencer ${dynamic} prise ${slot}`}>
                                    🎙️
                                  </button>
                                  <button className="ghost" disabled={busy !== null} onClick={() => void remove(midi, dynamic, slot)} aria-label={`Supprimer ${dynamic} prise ${slot}`}>
                                    ✕
                                  </button>
                                </>
                              ) : (
                                <button disabled={busy !== null} onClick={() => void record(midi, dynamic, slot)} aria-label={`Enregistrer ${dynamic} prise ${slot}`}>
                                  ＋ 🎙️
                                </button>
                              )}
                              {busy?.id === id && <span className="slot-live">{busy.phase === "countdown" ? busy.count : "🔴"}</span>}
                              {r && !r.ok && <span className="take-result bad">{r.text}</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
