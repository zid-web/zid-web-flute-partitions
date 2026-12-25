import { useCallback, useEffect, useRef, useState } from "react";
import {
  deletePhilharmonia,
  PHILHARMONIA_LINK,
  philharmoniaTakes,
  readPhilharmoniaZip,
  savePhilharmonia,
} from "../audio/philharmonia";
import { requestPersistentStorage } from "../lib/userScores";
import { SoundComparison } from "./SoundComparison";

/** « Banque de flûte » : ce qui est livré, l'import de la banque Philharmonia et la comparaison A/B/C. */
export function FluteBank() {
  const input = useRef<HTMLInputElement>(null);
  const [count, setCount] = useState(0);
  const [progress, setProgress] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [comparing, setComparing] = useState(false);

  const refresh = useCallback(() => philharmoniaTakes().then((t) => setCount(t.length)), []);
  useEffect(() => void refresh(), [refresh]);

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
        « Écouter » joue de vraies prises de flûte traversière (VSCO-2 CE, domaine public CC0) : son droit doux ou fort,
        son vibré, notes détachées avec leur propre attaque. Une prise sert à 2 demi-tons près au plus.
      </p>
      <p>
        Pour une prise réelle <b>par demi-ton</b>, de pp à f, ajoutez votre copie des{" "}
        <a href={PHILHARMONIA_LINK} target="_blank" rel="noreferrer">
          prises du Philharmonia Orchestra
        </a>{" "}
        (<code>all-samples.zip</code> ou <code>flute.zip</code>). Leur licence interdit de les redistribuer : elles
        restent sur cet appareil et ne sont pas dans la sauvegarde 💾.
      </p>
      <p>
        {count > 0 ? `✅ Philharmonia : ${count} prises sur cet appareil. ` : "Philharmonia : pas encore importée. "}
        <button disabled={progress !== null} onClick={() => input.current?.click()}>
          {count > 0 ? "Importer de nouveau" : "Importer le fichier zip"}
        </button>{" "}
        {count > 0 && (
          <button className="ghost" disabled={progress !== null} onClick={() => void deletePhilharmonia().then(refresh).then(() => setMessage(null))}>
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
