import { useEffect, useRef, useState } from "react";
import { caseNotes, type ComparisonCase, DYNAMICS_TO_COMPARE, NOTES_TO_COMPARE, phrase, reference, render } from "../audio/comparison";
import { analyseSound, type SoundQuality, spectrogram, timbreDistance } from "../audio/qualityAnalyzer";
import { midiToName } from "../lib/notes";

type Key = "A" | "B" | "C";
const TITLES: Record<Key, string> = { A: "A · Ancien moteur", B: "B · Vraies prises", C: "C · Vraie flûte, son brut" };

interface Sound {
  key: Key;
  buffer: AudioBuffer;
  quality: SoundQuality | null;
  note?: string;
}

/** Son en mono, pour les mesures. */
function mono(b: AudioBuffer): Float32Array {
  // voie gauche seule : additionner les voies annulerait des harmoniques (prise de son stéréo)
  return b.getChannelData(0);
}

function rmsOf(b: AudioBuffer): number {
  let s = 0;
  for (let ch = 0; ch < b.numberOfChannels; ch++) for (const v of b.getChannelData(ch)) s += v * v;
  return Math.sqrt(s / (b.length * b.numberOfChannels));
}

function Spectrogram({ buffer }: { buffer: AudioBuffer }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    const cols = spectrogram(mono(buffer), buffer.sampleRate, canvas.width, canvas.height);
    const image = g.createImageData(canvas.width, canvas.height);
    cols.forEach((col, x) =>
      col.forEach((v, r) => {
        const heat = Math.max(0, Math.min(1, (v + 80) / 80));
        const i = 4 * ((canvas.height - 1 - r) * canvas.width + x);
        image.data[i] = 255 * Math.min(1, heat * 2);
        image.data[i + 1] = 255 * Math.max(0, heat * 2 - 0.9);
        image.data[i + 2] = 255 * Math.max(0, heat * 4 - 3);
        image.data[i + 3] = 255;
      }),
    );
    g.putImageData(image, 0, 0);
  }, [buffer]);
  return <canvas ref={ref} width={240} height={160} role="img" aria-label="Spectrogramme, de 0 à 10 kHz" />;
}

const fr = (n: number, digits = 0) => n.toFixed(digits).replace(".", ",").replace("-", "−");

const ROWS: [string, (q: SoundQuality) => string][] = [
  ["Fondamentale", (q) => `${fr(q.f0, 1)} Hz (${q.cents > 0 ? "+" : ""}${fr(q.cents)} c)`],
  ["Harmoniques 2 à 5", (q) => `${q.harmonics.slice(0, 4).map((h) => fr(h)).join(" / ")} dB`],
  ["Brillance (évolution)", (q) => `${fr(q.centroid)} Hz (±${fr(q.centroidChange)} %)`],
  ["Souffle", (q) => `${fr(q.breathDb)} dB`],
  ["Attaque", (q) => `${fr(q.attackMs)} ms`],
  ["Extinction", (q) => `${fr(q.releaseMs)} ms`],
  ["Niveau / crête", (q) => `${fr(q.levelDb)} dB / ${fr(q.peak, 2)}`],
  ["Saturation", (q) => `${fr(q.clippedPercent, 2)} %`],
];

/** Écoute comparée, à volume égal, avec spectrogrammes et mesures. */
export function SoundComparison() {
  const [midi, setMidi] = useState(72);
  const [dynamic, setDynamic] = useState(1);
  const [kind, setKind] = useState<"tenue" | "detachee" | "phrase">("tenue");
  const [sounds, setSounds] = useState<Sound[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState<Key | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const srcRef = useRef<AudioBufferSourceNode | null>(null);

  useEffect(() => () => void ctxRef.current?.close(), []);
  const reset = () => {
    srcRef.current?.stop();
    setSounds(null);
    setMessage(null);
  };

  async function prepare() {
    setBusy(true);
    reset();
    try {
      const velocity = DYNAMICS_TO_COMPARE[dynamic].velocity;
      const c: ComparisonCase = { midi, velocity, detached: kind === "detachee" };
      const notes = kind === "phrase" ? phrase(velocity) : caseNotes(c);
      const [a, b, real] = await Promise.all([render("A", notes), render("B", notes), kind === "phrase" ? null : reference(c)]);
      const measure = (buffer: AudioBuffer) => (kind === "phrase" ? null : analyseSound(mono(buffer), buffer.sampleRate, midi));
      const list: Sound[] = [
        { key: "A", buffer: a, quality: measure(a) },
        { key: "B", buffer: b, quality: measure(b) },
      ];
      if (real)
        list.push({
          key: "C",
          buffer: real.buffer,
          quality: measure(real.buffer),
          note: real.independent ? (kind === "tenue" ? "note enflée (part du piano), que B n'utilise pas" : "prise que B n'utilise pas") : "même prise que B, sans traitement",
        });
      else setMessage(kind === "phrase" ? "Phrase : pas d'enregistrement C, la banque ne contient que des notes seules." : "Pas d'enregistrement C : cette note n'a pas été enregistrée ainsi.");
      setSounds(list);
    } catch (e) {
      setMessage(`⚠️ Comparaison impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  function play(s: Sound) {
    const ctx = (ctxRef.current ??= new AudioContext());
    void ctx.resume();
    srcRef.current?.stop();
    const src = ctx.createBufferSource();
    src.buffer = s.buffer;
    // même volume moyen pour tous : on compare le timbre, pas la force
    const gain = ctx.createGain();
    gain.gain.value = 0.09 / Math.max(rmsOf(s.buffer), 1e-6);
    src.connect(gain).connect(ctx.destination);
    src.onended = () => setPlaying((k) => (srcRef.current === src ? null : k));
    srcRef.current = src;
    setPlaying(s.key);
    src.start();
  }

  const real = sounds?.find((s) => s.key === "C")?.quality;
  return (
    <div className="sound-comparison">
      <div className="comparison-controls">
        <label>
          Jeu{" "}
          <select value={kind} onChange={(e) => (reset(), setKind(e.target.value as typeof kind))}>
            <option value="tenue">note tenue</option>
            <option value="detachee">note détachée</option>
            <option value="phrase">phrase (liée puis détachée)</option>
          </select>
        </label>
        {kind !== "phrase" && (
          <label>
            Note{" "}
            <select value={midi} onChange={(e) => (reset(), setMidi(Number(e.target.value)))}>
              {NOTES_TO_COMPARE.map((m) => (
                <option key={m} value={m}>
                  {midiToName(m)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Nuance{" "}
          <select value={dynamic} onChange={(e) => (reset(), setDynamic(Number(e.target.value)))}>
            {DYNAMICS_TO_COMPARE.map((d, i) => (
              <option key={d.label} value={i}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <button className="primary" disabled={busy} onClick={() => void prepare()}>
          {busy ? "Préparation…" : "Préparer les sons"}
        </button>
      </div>
      {message && <p className="muted">{message}</p>}
      {sounds && (
        <>
          <div className="comparison-sounds">
            {sounds.map((s) => (
              <figure key={s.key}>
                <Spectrogram buffer={s.buffer} />
                <figcaption>
                  <button onClick={() => play(s)}>
                    {playing === s.key ? "🔊" : "▶"} {TITLES[s.key]}
                  </button>
                  {s.note && <small className="muted">{s.note}</small>}
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="muted">
            Écoute à volume égal. Spectrogrammes de 0 à 10 kHz : les lignes sont les harmoniques, le fond entre elles est le
            souffle.
          </p>
          {sounds[0].quality && (
            <div className="comparison-table">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Mesure</th>
                    {sounds.map((s) => (
                      <th key={s.key} scope="col">
                        {s.key}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ROWS.map(([label, value]) => (
                    <tr key={label}>
                      <th scope="row">{label}</th>
                      {sounds.map((s) => (
                        <td key={s.key}>{s.quality ? value(s.quality) : "–"}</td>
                      ))}
                    </tr>
                  ))}
                  {real && (
                    <tr>
                      <th scope="row">Écart de timbre avec C</th>
                      {sounds.map((s) => (
                        <td key={s.key}>{s.quality ? `${fr(timbreDistance(s.quality, real), 1)} dB` : "–"}</td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
