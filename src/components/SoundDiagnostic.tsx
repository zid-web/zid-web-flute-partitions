// AMÉLIORATION #8 — mode diagnostic du son « Écouter ».
import { useEffect, useMemo, useRef, useState } from "react";
import { missingNotes } from "../lib/myFlute";
import { midiToName } from "../lib/notes";
import { describeNote, type NoteDiagnostic, setDiagnosticListener } from "../lib/sampler";

const PREF = "flute-partitions:diagnostic-son";

function loadPref(): boolean {
  try {
    return localStorage.getItem(PREF) === "oui";
  } catch {
    return false;
  }
}

/** Ce que le diagnostic montre d'une flûte (ancien ou nouveau moteur). */
export interface DiagnosedFlute {
  readonly roomLoaded: boolean;
  readonly usesMyFlute: boolean;
  readonly recordedNotes: number[];
}

interface Props {
  /** Flûte échantillonnée en cours (null : pas encore chargée, ou synthétiseur de secours). */
  flute: DiagnosedFlute | null;
  /** Hauteurs de la partition (pour le rapport « notes manquantes »). */
  pitches: number[];
}

/**
 * Interrupteur « Diagnostic du son » : pendant « Écouter », affiche note par note l'enregistrement
 * joué (Ma flûte ou référence, nuance, prise), la transposition, la vélocité, la durée et la boucle,
 * aussi dans la console ; et la liste des notes à enregistrer pour jouer tout le morceau avec votre
 * flûte.
 */
export function SoundDiagnostic({ flute, pitches }: Props) {
  const [on, setOn] = useState(loadPref);
  const [lines, setLines] = useState<{ key: number; text: string; warn: boolean }[]>([]);
  const timers = useRef<number[]>([]);
  const counter = useRef(0);

  useEffect(() => {
    if (!on) return;
    // branché avant « Écouter » : les premières notes programmées sont aussi affichées
    setDiagnosticListener((d: NoteDiagnostic) => {
      const text = describeNote(d);
      // affichée quand la note sonne (les notes sont programmées quelques secondes à l'avance)
      const delay = Math.max(0, (d.at - d.now) * 1000);
      timers.current.push(
        window.setTimeout(() => {
          (d.missing ? console.warn : console.info)(`[flûte] ${text}`);
          setLines((l) => [{ key: counter.current++, text, warn: d.missing }, ...l].slice(0, 12));
        }, delay),
      );
    });
    return () => {
      setDiagnosticListener(undefined);
      timers.current.forEach(clearTimeout);
      timers.current = [];
    };
  }, [on]);

  const report = useMemo(
    () => (flute && flute.usesMyFlute ? missingNotes(pitches, flute.recordedNotes) : null),
    [flute, pitches],
  );

  return (
    <div className="sound-diagnostic">
      <label className="toggle">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setOn(e.target.checked);
            setLines([]);
            try {
              localStorage.setItem(PREF, e.target.checked ? "oui" : "non");
            } catch {
              // préférence non mémorisée
            }
          }}
        />
        🔬 Diagnostic du son
      </label>
      {on && (
        <div className="diagnostic-body">
          {!flute && <p className="muted">Appuyez sur « Écouter » : les notes jouées s'afficheront ici.</p>}
          {flute && (
            <p className="muted">
              Salle : {flute.roomLoaded ? "importée (Ma flûte → Salle)" : "calculée par l'application"} · Ma flûte :{" "}
              {flute.usesMyFlute
                ? `${flute.recordedNotes.length} note${flute.recordedNotes.length > 1 ? "s" : ""} enregistrée${flute.recordedNotes.length > 1 ? "s" : ""} (${flute.recordedNotes.map((m) => midiToName(m)).join(", ")})`
                : "aucun enregistrement utilisé (flûte de référence)"}
            </p>
          )}
          {report && (
            <p className={report.length ? "diagnostic-missing" : "muted"}>
              {report.length === 0
                ? "✅ Toutes les notes de ce morceau sont jouées avec votre flûte."
                : `⚠️ Notes manquantes (jouées par la flûte de référence) : ${report
                    .map((r) =>
                      r.target === null
                        ? `${r.pitches.map((p) => midiToName(p)).join(", ")} (hors tessiture)`
                        : `enregistrez le ${midiToName(r.target)} pour ${r.pitches.map((p) => midiToName(p)).join(", ")}`,
                    )
                    .join(" ; ")}.`}
            </p>
          )}
          <ol className="diagnostic-log" aria-live="off">
            {lines.map((l) => (
              <li key={l.key} className={l.warn ? "warn" : ""}>
                {l.text}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
