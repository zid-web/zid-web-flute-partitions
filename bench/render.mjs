/**
 * Rend les partitions du banc avec un moteur, dans un vrai navigateur, par les classes de « Écouter ».
 *   npx vite --port 5173            (version à mesurer)
 *   node bench/render.mjs http://localhost:5173/ B sortie/ [mesures|phrases|tout|ecoute]
 * Sortie : <nom>.f32 (stéréo entrelacée, 44,1 kHz, 32 bits flottants : l'écrêtage reste visible) et
 * <nom>.json (notes demandées, prises jouées).
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { LISTENING, MEASURES, PHRASES } from "./corpus.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const [url, engine, out, which = "tout"] = process.argv.slice(2);
const sets = which === "ecoute" ? LISTENING : { ...(which !== "phrases" ? MEASURES : {}), ...(which !== "mesures" ? PHRASES : {}) };
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
await Promise.all(
  Object.entries(sets).map(async ([name, notes]) => {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.error(name, e.message));
    // salle calculée à partir d'un tirage au hasard : même tirage pour toutes les versions, sinon les fins
    // de note de deux rendus ne sont pas comparables
    await page.addInitScript((GRAINE) => {
      let seed = GRAINE;
      Math.random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;
    }, Number(process.env.GRAINE ?? 1));
    await page.goto(url);
    const { data, takes } = await page.evaluate(
      async ({ engine, notes }) => {
        const { render } = await import("/src/audio/comparison.ts");
        const { setDiagnosticListener } = await import("/src/lib/sampler.ts");
        const takes = [];
        setDiagnosticListener((d) => takes.push({ at: d.at, midi: d.midi, sample: d.sample, ratio: d.ratio, source: d.source }));
        // par tranches de 40 notes : jusqu'à la 0.9.0 d'essai, le moteur coupait les plus anciennes au-delà
        // de 64 notes programmées (les séries plus longues ont un silence toutes les deux notes)
        const parts = [];
        for (let i = 0; i < notes.length; i += notes.length > 64 ? 40 : notes.length) {
          const some = notes.slice(i, i + (notes.length > 64 ? 40 : notes.length));
          const from = some[0].start;
          parts.push({ from, b: await render(engine, some.map((n) => ({ ...n, start: n.start - from }))) });
        }
        const last = parts[parts.length - 1];
        const x = new Float32Array(2 * (Math.round(last.from * 44100) + last.b.length));
        for (const { from, b } of parts) {
          const o = Math.round(from * 44100);
          for (const c of [0, 1]) b.getChannelData(c).forEach((v, i) => (x[2 * (o + i) + c] += v));
        }
        const u = new Uint8Array(x.buffer);
        let s = "";
        for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
        return { data: btoa(s), takes };
      },
      { engine, notes },
    );
    writeFileSync(`${out}/${name}.f32`, Buffer.from(data, "base64"));
    writeFileSync(`${out}/${name}.json`, JSON.stringify({ engine, lead: 0.1, notes, takes }));
    await page.close();
  }),
);
await browser.close();
console.log(engine, Object.keys(sets).length, "rendus");
