/**
 * Scénarios d'usage dans l'application construite, par ses vrais boutons (Chromium).
 *   node bench/scenarios.mjs http://localhost:5190/ [zip Philharmonia] [nom du scénario]
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { longScore } from "./score.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const [url, zip, only] = process.argv.slice(2);
const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--enable-precise-memory-info"] });
const tapCode = readFileSync(new URL("tap.js", import.meta.url), "utf8");

async function open() {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(tapCode);
  await page.goto(url);
  return { context, page, errors };
}
const ready = (page) => page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Écouter/.test(b.textContent) && !b.disabled), null, { timeout: 60000 });
const listen = (page) => page.getByRole("button", { name: /Écouter/ }).first();
const stop = (page) => page.getByRole("button", { name: /Stop/ }).first();
const tap = (page, m = "") => page.evaluate((x) => window.__tap?.read(x), m);
/** Attend qu'une condition asynchrone de la page soit vraie (waitForFunction n'attend pas les promesses). */
async function until(page, condition, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await page.waitForTimeout(100)) if (await page.evaluate(condition)) return;
  throw new Error("attente dépassée : " + condition);
}
const sounding = (page) => until(page, async () => window.__tap !== null && (await window.__tap.read("")).first > 0);
const heap = async (page) => {
  const c = await page.context().newCDPSession(page);
  await c.send("HeapProfiler.collectGarbage");
  return page.evaluate(() => performance.memory.usedJSHeapSize / 1048576);
};
async function load(page, name, measures, bpm = 60) {
  const s = longScore(measures, bpm);
  s.xml = s.xml.replace(/Endurance \d+/, name);
  await page.locator("input[type=file][accept*=mxl]").setInputFiles({ name: `${name}.musicxml`, mimeType: "application/xml", buffer: Buffer.from(s.xml) });
  await page.locator(".card").filter({ hasText: name }).first().click({ timeout: 60000 });
  await ready(page);
  return s;
}
/** Délai entre le clic et le premier son sorti, prises déjà en mémoire. */
async function latency(page) {
  await tap(page, "reset");
  const clicked = await page.evaluate(() => {
    const t = window.__tap.ctx.currentTime;
    [...document.querySelectorAll("button")].find((b) => /Écouter/.test(b.textContent)).click();
    return t;
  });
  await sounding(page);
  return Math.round(((await tap(page)).first - clicked) * 1000);
}

const scenarios = {
  "100 notes": async () => {
    const { page, errors, context } = await open();
    const s = await load(page, "Cent", 24, 240);
    await listen(page).click();
    await sounding(page);
    await ready(page);
    const t = await tap(page);
    await context.close();
    return { notes: s.count, clics: t.clicks, crete: +t.peak.toFixed(2), errors };
  },
  "500 notes": async () => {
    const { page, errors, context } = await open();
    const s = await load(page, "Cinqcents", 116, 480);
    await listen(page).click();
    await sounding(page);
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Écouter/.test(b.textContent) && !b.disabled), null, { timeout: 80000 });
    const t = await tap(page);
    await context.close();
    return { notes: s.count, secondes: s.seconds, clics: t.clicks, crete: +t.peak.toFixed(2), errors };
  },
  "30 × lecture / arrêt, délai de départ": async () => {
    const { page, errors, context } = await open();
    await page.locator(".card").filter({ hasText: /Menuet/ }).first().click();
    await ready(page);
    await listen(page).click();
    await sounding(page);
    await stop(page).click();
    const before = await heap(page);
    const delays = [];
    let clicks = 0;
    await page.waitForTimeout(300);
    for (let i = 0; i < 8; i++) {
      await page.waitForTimeout(2200); // silence complet : sinon la résonance d'avant compterait pour un premier son
      delays.push(await latency(page));
      await stop(page).click();
    }
    for (let i = 0; i < 30; i++) {
      await listen(page).click();
      await page.waitForTimeout(150 + ((i * 97) % 500));
      await stop(page).click();
      await page.waitForTimeout(120);
      clicks += (await tap(page)).clicks;
    }
    const after = await heap(page);
    await context.close();
    delays.sort((a, b) => a - b);
    return { delaiMedianMs: delays[4], delaiMaxMs: delays[7], clics: clicks, memoireMo: [before, after].map((v) => +v.toFixed(1)), errors };
  },
  "10 chargements de partitions": async () => {
    const { page, errors, context } = await open();
    const memory = [];
    for (let i = 0; i < 10; i++) {
      await page.locator(".card").filter({ hasText: [/Menuet/, /joie/i, /Frère/, /Clair/i, /Carmen/][i % 5] }).first().click();
      await ready(page);
      await listen(page).click();
      await page.waitForTimeout(1200);
      await stop(page).click();
      await page.getByRole("button", { name: /Bibliothèque|Retour/ }).first().click();
      await page.locator(".card").first().waitFor();
      memory.push(+(await heap(page)).toFixed(1));
    }
    await context.close();
    return { memoireMo: memory, errors };
  },
  "hors ligne après une écoute": async () => {
    const { page, errors, context } = await open();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => 0));
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await page.locator(".card").filter({ hasText: /Menuet/ }).first().click();
    await ready(page);
    await listen(page).click();
    await sounding(page);
    await until(page, async () => (await (await caches.open("flute-prises-v3")).keys()).length >= 70);
    const kept = await page.evaluate(async () => (await (await caches.open("flute-prises-v3")).keys()).length);
    await context.setOffline(true);
    await page.reload();
    await page.locator(".card").filter({ hasText: /joie/i }).first().click();
    await ready(page);
    await listen(page).click();
    await sounding(page);
    const warnings = await page.locator(".message, .sound-note").allTextContents();
    await context.close();
    return { prisesGardees: kept, joueHorsLigne: true, avertissements: warnings, errors };
  },
  "prises introuvables": async () => {
    const { page, errors, context } = await open();
    await context.route(/flute-vsco/, (r) => r.abort());
    await page.locator(".card").filter({ hasText: /Menuet/ }).first().click();
    await ready(page);
    await listen(page).click();
    await sounding(page);
    const warnings = await page.locator(".message, .sound-note").allTextContents();
    await context.close();
    return { avertissements: warnings, errors };
  },
  ...(zip && {
    "import du vrai zip, 10 changements de banque": async () => {
      const { page, errors, context } = await open();
      await page.getByRole("button", { name: /Ma flûte/ }).first().click();
      const t0 = Date.now();
      await page.locator("input[aria-label='Fichier zip du Philharmonia']").setInputFiles(zip);
      await page.getByText(/prises importées/).waitFor({ timeout: 90000 });
      const seconds = (Date.now() - t0) / 1000;
      const facts = await page.locator(".bank-facts li").allTextContents();
      const heard = [];
      for (let i = 0; i < 10; i++) {
        if (!(await page.locator(".flute-bank").count())) await page.getByRole("button", { name: /Ma flûte/ }).first().click();
        await page.getByRole("radio", { name: i % 2 ? /Philharmonia/ : /VSCO/ }).check();
        await page.getByRole("button", { name: /Bibliothèque|Retour/ }).first().click();
        await page.evaluate(() => localStorage.setItem("flute-partitions:diagnostic-son", "oui"));
        const log = [];
        const on = (m) => m.text().startsWith("[flûte]") && log.push(m.text());
        page.on("console", on);
        await page.locator(".card").filter({ hasText: /Menuet/ }).first().click();
        await ready(page);
        await listen(page).click();
        for (let k = 0; k < 80 && log.length < 3; k++) await page.waitForTimeout(100);
        await stop(page).click();
        page.off("console", on);
        heard.push([...new Set(log.map((l) => (/VSCO/.test(l) ? "V" : /Philharmonia/.test(l) ? "P" : "?")))].join("+"));
        await page.getByRole("button", { name: /Bibliothèque|Retour/ }).first().click();
      }
      await context.close();
      return { importSecondes: seconds, banqueEntendue: heard.join(" "), facts, errors };
    },
  }),
};
await Promise.all(
  Object.entries(scenarios).filter(([name]) => !only || name.includes(only)).map(async ([name, run]) => {
    try {
      console.log(name, ":", JSON.stringify(await run()));
    } catch (e) {
      console.log(name, ": ÉCHEC", e.message.split("\n").slice(0, 6).join(" | "));
    }
  }),
);
await browser.close();
