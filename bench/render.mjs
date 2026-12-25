/**
 * Rend les partitions du banc avec un moteur, dans un vrai navigateur, par les classes de « Écouter ».
 *   npx vite --port 5173            (version à mesurer)
 *   node bench/render.mjs http://localhost:5173/ B sortie/ [mesures|phrases|tout]
 * Sortie : <nom>.f32 (stéréo entrelacée, 44,1 kHz, 32 bits flottants : l'écrêtage reste visible) et
 * <nom>.json (notes demandées, prises jouées).
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { MEASURES, PHRASES } from "./corpus.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const [url, engine, out, which = "tout"] = process.argv.slice(2);
const sets = { ...(which !== "phrases" ? MEASURES : {}), ...(which !== "mesures" ? PHRASES : {}) };
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
await Promise.all(
  Object.entries(sets).map(async ([name, notes]) => {
    const page = await browser.newPage();
    page.on("pageerror", (e) => console.error(name, e.message));
    await page.goto(url);
    const { data, takes } = await page.evaluate(
      async ({ engine, notes }) => {
        const { render } = await import("/src/audio/comparison.ts");
        const { setDiagnosticListener } = await import("/src/lib/sampler.ts");
        const takes = [];
        setDiagnosticListener((d) => takes.push({ at: d.at, midi: d.midi, sample: d.sample, ratio: d.ratio, source: d.source }));
        const b = await render(engine, notes);
        const [l, r] = [b.getChannelData(0), b.getChannelData(1)];
        const x = new Float32Array(l.length * 2);
        for (let i = 0; i < l.length; i++) (x[2 * i] = l[i]), (x[2 * i + 1] = r[i]);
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
