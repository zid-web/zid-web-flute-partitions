/**
 * Lecture continue dans l'application construite, par ses vrais boutons.
 *   npm run build && npx vite preview --port 5190
 *   node bench/endurance.mjs http://localhost:5190/ <minutes> <sortie.json>
 * Toutes les 30 s : heure audio contre horloge, mémoire, processeur, clics, trous, blocages de l'écran.
 */
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { longScore } from "./score.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const [url, minutes, out] = process.argv.slice(2);
const score = longScore(Math.ceil((Number(minutes) * 60) / 4));
const server = await chromium.launchServer({ args: ["--autoplay-policy=no-user-gesture-required"] });
const pid = server.process().pid;
const browser = await chromium.connect(server.wsEndpoint());
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("crash", () => errors.push("page plantée"));
await page.addInitScript(readFileSync(new URL("tap.js", import.meta.url), "utf8"));
await page.goto(url);
await page.locator("input[type=file][accept*=mxl]").setInputFiles({ name: "endurance.musicxml", mimeType: "application/xml", buffer: Buffer.from(score.xml) });
const t0 = Date.now();
await page.locator(".card").filter({ hasText: /Endurance/ }).first().click({ timeout: 60000 });
const listen = page.getByRole("button", { name: /Écouter/ }).first();
await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Écouter/.test(b.textContent) && !b.disabled), null, { timeout: 120000 });
console.log("partition ouverte en", Date.now() - t0, "ms,", score.count, "notes");
await listen.click();
await page.waitForFunction(() => window.__tap && window.__tap.ctx.currentTime > 1, null, { timeout: 60000 });
const cdp = await page.context().newCDPSession(page);
/** Processus du navigateur : [secondes de processeur, Mo], total des descendants. */
const usage = () => {
  const rows = execSync("ps -eo pid,ppid,rss,cputimes").toString().trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/).map(Number));
  const mine = new Set([pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [p, pp] of rows) if (mine.has(pp) && !mine.has(p)) mine.add(p), (grew = true);
  }
  return rows.filter((r) => mine.has(r[0])).reduce((s, r) => [s[0] + r[3], s[1] + r[2] / 1024], [0, 0]);
};
const samples = [];
const start = Date.now();
const first = await page.evaluate(() => window.__tap.read("reset"));
let last = { t: start, cpu: usage()[0] };
while (Date.now() - start < Number(minutes) * 60000 - 20000) {
  await new Promise((r) => setTimeout(r, Math.min(30000, Number(minutes) * 10000)));
  await cdp.send("HeapProfiler.collectGarbage");
  const [tap, heap, long, stop] = await Promise.all([
    page.evaluate(() => window.__tap.read("")),
    page.evaluate(() => performance.memory.usedJSHeapSize / 1048576),
    page.evaluate(() => ({ ...window.__long })),
    page.getByRole("button", { name: /Stop/ }).count(),
  ]);
  const [cpu, rss] = usage();
  const now = Date.now();
  const s = { min: (now - start) / 60000, driftMs: (tap.time - first.time) * 1000 - (now - start), clicks: tap.clicks, peak: tap.peak, over: tap.over, gapS: tap.maxGap / tap.rate, heapMB: heap, rssMB: rss, cpuPercent: (100 * (cpu - last.cpu)) / ((now - last.t) / 1000), longTasks: long, playing: stop > 0 };
  last = { t: now, cpu };
  samples.push(s);
  writeFileSync(out, JSON.stringify({ score: { count: score.count, seconds: score.seconds }, errors, clickAt: tap.clickAt, samples }));
  console.log(JSON.stringify(s));
}
console.log("erreurs :", errors.length ? errors : "aucune");
await browser.close();
await server.close();
