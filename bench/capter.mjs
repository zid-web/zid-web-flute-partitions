/**
 * Notes exactes que l'application envoie au moteur pour un morceau du catalogue (nuances, liaisons,
 * articulations, ornements et ralentis lus sur la partition) : elle s'ouvre, on appuie sur « Écouter ».
 *   npx vite --port 5181 & node bench/capter.mjs http://localhost:5181/ sortie.json "Menuet" "Carmen"
 * PHRASE=0 : lecture stricte, sans le phrasé.
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const { chromium } = createRequire(import.meta.url)("playwright");
const [url, out, ...titles] = process.argv.slice(2);
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const result = {};
for (const title of titles) {
  const page = await browser.newPage();
  await page.addInitScript((on) => localStorage.setItem("flute-partitions:phrase", on), process.env.PHRASE === "0" ? "off" : "on");
  await page.goto(url);
  await page.evaluate(async () => {
    const { NoteStream } = await import("/src/lib/noteStream.ts");
    const { MultisampledFlute } = await import("/src/audio/MultisampledFlute.ts");
    // tout le morceau d'un coup, sans le jouer
    const take = NoteStream.prototype.take;
    NoteStream.prototype.take = function () {
      return take.call(this, Infinity);
    };
    window.__notes = [];
    MultisampledFlute.prototype.schedule = (notes) => void window.__notes.push(...notes);
  });
  await page.locator(".card").filter({ hasText: title }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Écouter/.test(b.textContent) && !b.disabled), null, { timeout: 60000 });
  await page.getByRole("button", { name: /Écouter/ }).first().click();
  await page.waitForFunction(() => window.__notes.length > 0, null, { timeout: 60000 });
  result[title] = await page.evaluate(() => window.__notes);
  await page.close();
}
await browser.close();
writeFileSync(out, JSON.stringify(result));
console.log(Object.entries(result).map(([k, v]) => `${k} : ${v.length} notes`).join("\n"));
