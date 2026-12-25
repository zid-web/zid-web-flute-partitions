import { useCallback, useEffect, useRef, useState } from "react";
import { loadBank, saveBank } from "../audio/createFlute";
import { type Bank, bankSummary, coverage, COVERAGE_DYNAMICS, COVERAGE_STYLES, type FluteTake, vscoTakes } from "../audio/fluteLibrary";
import {
  deletePhilharmonia,
  PHILHARMONIA_LINK,
  philharmoniaTakes,
  readPhilharmoniaZip,
  savePhilharmonia,
} from "../audio/philharmonia";
import { vscoRows } from "../audio/takeStore";
import { midiToName } from "../lib/notes";
import { requestPersistentStorage } from "../lib/userScores";
import { SoundComparison } from "./SoundComparison";

const NAMES: Record<Bank, string> = { vsco: "VSCO-2 CE (livrée)", philharmonia: "Philharmonia (la vôtre)" };
const LIMITS: Record<Bank, string> = {
  vsco: "une hauteur enregistrée sur quatre environ ; pas de mezzo-piano tenu (simulé entre p et mf) ; pas de détachées sous Sol4 (prises tenues raccourcies) ; aucune liaison enregistrée (le passage d'une note à l'autre est calculé).",
  philharmonia: "sons courts (1 à 2 s, prolongés pour les notes longues) ; sans vibrato ; aucune liaison enregistrée (le passage d'une note à l'autre est calculé).",
};

/** Ce que contient la banque jouée, et ce qu'elle ne contient pas. */
function BankDetails({ bank, takes }: { bank: Bank; takes: FluteTake[] }) {
  const s = bankSummary(takes);
  return (
    <>
      <ul className="bank-facts">
        <li>
          <b>{s.takes} prises</b>, de {midiToName(s.recorded[0])} à {midiToName(s.recorded[s.recorded.length - 1])}
        </li>
        <li>
          Hauteurs enregistrées : {s.recorded.length} sur 40 ; {s.transposed.length} jouées par une prise voisine (2 demi-tons au plus)
          {s.missing.length > 0 && ` ; non jouables : ${s.missing.map((m) => midiToName(m)).join(", ")}`}
        </li>
        <li>
          Nuances enregistrées : tenues {s.heldDynamics.join(", ")} ; détachées {s.shortDynamics.join(", ") || "aucune"}
        </li>
        <li>Jeux : son tenu droit{s.vibrato ? ", tenu vibré" : ""}, détaché</li>
        <li>Limites : {LIMITS[bank]}</li>
      </ul>
      <details>
        <summary>Couverture note par note</summary>
        <p className="muted">
          Décalage en demi-tons de la prise jouée (0 = note enregistrée) ; ≈ nuance simulée : volume et brillance ajustés ; ◦ prise
          tenue raccourcie, faute de détachée enregistrée.
        </p>
        <div className="comparison-table bank-coverage">
          <table>
            <thead>
              <tr>
                <th scope="col">Note</th>
                {COVERAGE_STYLES.flatMap((st) =>
                  COVERAGE_DYNAMICS.map((d) => (
                    <th key={st.label + d.label} scope="col">
                      {st.label} {d.label}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {coverage(takes).map((row) => (
                <tr key={row.midi}>
                  <th scope="row">{midiToName(row.midi)}</th>
                  {row.cells.map((c) => (
                    <td key={c.style + c.dynamic}>
                      {c.take ? `${c.shift > 0 ? "+" : c.shift < 0 ? "−" : ""}${Math.abs(c.shift)}${c.simulated ? " ≈" : ""}${c.replaced ? " ◦" : ""}` : "✗"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

/** « Banque de flûte » : ce qui est livré, l'import de la banque Philharmonia et la comparaison A/B/C. */
export function FluteBank() {
  const input = useRef<HTMLInputElement>(null);
  const [imported, setImported] = useState<FluteTake[]>([]);
  const [bundled, setBundled] = useState<FluteTake[]>([]);
  const [bank, setBank] = useState<Bank>(loadBank);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [comparing, setComparing] = useState(false);

  const refresh = useCallback(() => philharmoniaTakes().then(setImported), []);
  useEffect(() => {
    void refresh();
    vscoRows().then((rows) => setBundled(vscoTakes(rows)), () => setMessage({ text: "⚠️ Banque livrée illisible.", error: true }));
  }, [refresh]);
  const count = imported.length;
  const active: Bank = bank === "philharmonia" && count > 0 ? "philharmonia" : "vsco";
  const takes = active === "vsco" ? bundled : imported;
  const choose = (b: Bank) => {
    saveBank(b);
    setBank(b);
  };

  async function importZip(file: File) {
    setMessage(null);
    setProgress("Lecture du fichier…");
    try {
      const files = await readPhilharmoniaZip(file, (done, total) => {
        if (done % 50 === 0) setProgress(`Lecture des prises… ${done}/${total}`);
      });
      setProgress("Enregistrement sur l'appareil…");
      await savePhilharmonia(files);
      void requestPersistentStorage();
      await refresh();
      choose("philharmonia");
      setMessage({ text: `✅ ${files.size} prises importées : « Écouter » les utilise dès maintenant.` });
    } catch (e) {
      setMessage({ text: `⚠️ ${e instanceof Error ? e.message : String(e)}`, error: true });
    } finally {
      setProgress(null);
    }
  }

  return (
    <section className="my-flute-intro flute-bank">
      <h2>🎧 Banque de flûte</h2>
      <p>
        « Écouter » joue de vraies prises d'une seule flûte traversière, du début à la fin du morceau. Attaque, souffle,
        vibrato et fin de note sont ceux du flûtiste ; la coloration de la salle et les lentes dérives de justesse et de
        volume ont été corrigées.
      </p>
      {count > 0 ? (
        <fieldset className="bank-choice">
          <legend>Banque jouée</legend>
          {(["vsco", "philharmonia"] as const).map((b) => (
            <label key={b}>
              <input type="radio" name="banque" checked={active === b} onChange={() => choose(b)} /> {NAMES[b]}
            </label>
          ))}
        </fieldset>
      ) : (
        <p>
          Banque jouée : <b>{NAMES.vsco}</b>, domaine public (CC0)
        </p>
      )}
      {takes.length > 0 && <BankDetails bank={active} takes={takes} />}
      <p>
        Pour une prise réelle <b>par demi-ton</b>, de pp à f, ajoutez votre copie des{" "}
        <a href={PHILHARMONIA_LINK} target="_blank" rel="noreferrer">
          prises du Philharmonia Orchestra
        </a>{" "}
        (<code>all-samples.zip</code> ou <code>flute.zip</code>). Leur licence interdit de les redistribuer : elles
        restent sur cet appareil et ne sont pas dans la sauvegarde 💾. Les deux banques ne sont jamais mélangées.
      </p>
      <p>
        {count > 0 ? `✅ Philharmonia : ${count} prises sur cet appareil. ` : "Philharmonia : pas encore importée. "}
        <button disabled={progress !== null} onClick={() => input.current?.click()}>
          {count > 0 ? "Importer de nouveau" : "Importer le fichier zip"}
        </button>{" "}
        {count > 0 && (
          <button className="ghost" disabled={progress !== null} onClick={() => void deletePhilharmonia().then(refresh).then(() => (choose("vsco"), setMessage(null)))}>
            Retirer
          </button>
        )}
      </p>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        hidden
        aria-label="Fichier zip du Philharmonia"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void importZip(file);
        }}
      />
      {progress && <p role="status">{progress}</p>}
      {message && <p className={message.error ? "message error" : "muted"}>{message.text}</p>}
      <button onClick={() => setComparing((v) => !v)}>{comparing ? "Fermer la comparaison" : "🆚 Comparer A / B / C"}</button>
      {comparing && <SoundComparison />}
    </section>
  );
}
