/**
 * Compatibilité : l'application dans un vrai navigateur, conduit par son pilote WebDriver.
 *   npm run build && npx vite preview --port 5190 & npx vite --port 5181 &
 *   node bench/navigateurs.mjs firefox|safari|webkitgtk [pilote] [navigateur]
 * 1. par les boutons : ouvrir une partition, écouter, arrêter, rejouer (clics, crête, délai de départ) ;
 * 2. mêmes notes rendues hors temps réel, comparées au rendu de Chromium (`reference-chromium.json`,
 *    écrit par `node bench/navigateurs.mjs chromium`).
 * 3. avec SERVEUR=<pid du serveur de l'application> : hors ligne, le serveur arrêté pour de bon.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PHRASES } from "./corpus.mjs";

const APP = process.env.APP ?? "http://localhost:5190/";
const DEV = process.env.DEV ?? "http://localhost:5181/";
const [kind, driver, binary] = process.argv.slice(2);
const refFile = new URL("reference-chromium.json", import.meta.url);
const tapCode = readFileSync(new URL("tap.js", import.meta.url), "utf8");
const TESTED = ["03-phrase-legato", "04-phrase-staccato", "09-nuances-changeantes"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Dans la page : niveau (dB) toutes les 20 ms de chaque phrase, et crête. */
const renderCode = `async (phrases) => {
  // même salle calculée (tirée au hasard) dans tous les navigateurs
  let seed = 1;
  Math.random = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;
  const { render } = await import("/src/audio/comparison.ts");
  const out = {};
  for (const [name, notes] of Object.entries(phrases)) {
    const b = await render("B", notes);
    const x = [b.getChannelData(0), b.getChannelData(1)], levels = [];
    let peak = 0;
    for (let i = 0; i + 882 <= b.length; i += 882) {
      let s = 0;
      for (const c of x) for (let k = 0; k < 882; k++) { s += c[i + k] ** 2; peak = Math.max(peak, Math.abs(c[i + k])); }
      levels.push(+(10 * Math.log10(s / 1764 + 1e-10)).toFixed(2));
    }
    out[name] = { peak, levels };
  }
  return out;
}`;
const phrases = Object.fromEntries(TESTED.map((n) => [n, PHRASES[n]]));

if (kind === "chromium") {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const b = await chromium.launch();
  const p = await b.newPage();
  await p.goto(DEV);
  const r = await p.evaluate(`(${renderCode})(${JSON.stringify(phrases)})`);
  writeFileSync(refFile, JSON.stringify(r));
  await b.close();
  console.log("référence écrite");
  process.exit();
}

const PORT = 4700 + Math.floor(Math.random() * 200);
const command = driver ?? { safari: "safaridriver", firefox: "geckodriver", webkitgtk: "WebKitWebDriver" }[kind];
const proc = spawn(command, kind === "webkitgtk" ? [`--port=${PORT}`] : ["--port", String(PORT)], { stdio: ["ignore", "inherit", "inherit"] });
const call = async (method, path, body) => {
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined });
  const { value } = await r.json();
  if (value?.error) throw new Error(`${value.error} : ${value.message}`);
  return value;
};
const capabilities = {
  firefox: { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"], ...(binary ? { binary } : {}), prefs: { "media.autoplay.default": 0 } } },
  safari: { browserName: "safari", "webkit:WebRTC": { DisableInsecureMediaCapture: true } },
  webkitgtk: { browserName: "MiniBrowser", "webkitgtk:browserOptions": { binary, args: ["--automation"] } },
}[kind];
const report = { navigateur: kind };
let session;
try {
  for (let i = 0; i < 50; i++) {
    await sleep(300);
    if (await call("GET", "/status").catch(() => null)) break;
  }
  const made = await call("POST", "/session", { capabilities: { alwaysMatch: capabilities } });
  session = `/session/${made.sessionId}`;
  report.version = `${made.capabilities.browserName} ${made.capabilities.browserVersion ?? ""} (${made.capabilities.platformName ?? ""})`;
  await call("POST", `${session}/timeouts`, { script: 90000, pageLoad: 60000 });
  const run = (code, ...args) => call("POST", `${session}/execute/async`, { script: `const done=arguments[arguments.length-1];(${code})(...Array.from(arguments).slice(0,-1)).then(v=>done({v}),e=>done({e:String(e&&e.stack||e)}))`, args }).then((r) => {
    if (r?.e) throw new Error(r.e);
    return r?.v;
  });
  const click = async (xpath, seconds = 40) => {
    for (const end = Date.now() + seconds * 1000; ; await sleep(150)) {
      const found = await call("POST", `${session}/elements`, { using: "xpath", value: xpath });
      if (found.length) {
        try {
          await run("async () => scrollTo(0, 0)");
          return await call("POST", `${session}/element/${Object.values(found[0])[0]}/click`);
        } catch (e) {
          if (Date.now() > end) throw e;
        }
      }
      if (Date.now() > end) throw new Error(`introuvable : ${xpath}`);
    }
  };
  const button = (t) => `//button[contains(normalize-space(.),"${t}") and not(@disabled)]`;

  await call("POST", `${session}/window/rect`, { width: 1400, height: 1000 }).catch(() => {});
  await call("POST", `${session}/url`, { url: APP });
  await run(`async (code) => { window.__err = []; addEventListener("error", (e) => __err.push(e.message)); addEventListener("unhandledrejection", (e) => __err.push(String(e.reason))); (0, eval)(code); }`, tapCode);
  await click('//*[contains(@class,"card")][contains(.,"Menuet")]//*[self::button or self::a or self::h3 or self::h2][1] | //button[contains(@class,"card")][contains(.,"Menuet")]');
  await click(button("Écouter"));
  const wait = async (what, seconds) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) if (await run(what)) return true;
    return false;
  };
  const heard = `async () => window.__tap !== null && (await window.__tap.read("")).first > 0`;
  report.son = await wait(heard, 30);
  await sleep(8000);
  const read = async (m = "") => run(`async (m) => { const t = await window.__tap.read(m); return { ...t, state: __tap.ctx.state }; }`, m);
  report.contexte = await run(`async () => (window.__tap ? { etat: __tap.ctx.state, heure: __tap.ctx.currentTime } : "aucun")`);
  report.boutons = await run(`async () => [...document.querySelectorAll("button")].map((b) => b.textContent.trim()).filter((t) => /Stop|Écouter|Jouer/.test(t))`);
  if (report.son) {
    const t = await read();
    Object.assign(report, { etat: t.state, frequence: t.rate, clics: t.clicks, clicA: t.clickAt, crete: +t.peak.toFixed(3), auDessusDe1: t.over });
    await click(button("Stop"));
    await sleep(2300);
    await read("reset");
    const before = await run(`async () => __tap.ctx.currentTime`);
    await click(button("Écouter"));
    if (await wait(heard, 20)) report.delaiRelectureMs = Math.round(((await read()).first - before) * 1000) + " (clic du pilote compris)";
    await click(button("Stop"));
  }
  report.alertes = await run(`async () => [...document.querySelectorAll(".message, .sound-note")].map((e) => e.textContent)`);
  report.erreurs = await run(`async () => window.__err`);

  if (process.env.SERVEUR && report.son) {
    // un échec ici n'empêche pas les mesures suivantes
    try {
      const kept = `async () => (navigator.serviceWorker && (await navigator.serviceWorker.getRegistration()) ? (await caches.has("flute-prises-v3")) ? (await (await caches.open("flute-prises-v3")).keys()).length : 0 : -1)`;
      await call("POST", `${session}/url`, { url: APP }); // la page passe sous le contrôle du service worker
      await run("async (code) => { (0, eval)(code); }", tapCode);
      await click('//*[contains(@class,"card")][contains(.,"Menuet")]//*[self::button or self::a or self::h3 or self::h2][1] | //button[contains(@class,"card")][contains(.,"Menuet")]');
      await click(button("Écouter"));
      let n = 0;
      for (const end = Date.now() + 60000; Date.now() < end && n < 70 && n >= 0; await sleep(1000)) n = await run(kept);
      report.horsLigne = { prisesGardees: n };
      process.kill(Number(process.env.SERVEUR));
      await sleep(1500);
      report.horsLigne.serveur = await fetch(APP).then(() => "ENCORE JOIGNABLE", () => "arrêté");
      await call("POST", `${session}/url`, { url: APP });
      await run("async (code) => { window.__err = []; addEventListener('error', (e) => __err.push(e.message)); (0, eval)(code); }", tapCode);
      await click('//*[contains(@class,"card")][contains(.,"joie")]//*[self::button or self::a or self::h3 or self::h2][1] | //button[contains(@class,"card")][contains(.,"joie")]');
      await click(button("Écouter"));
      report.horsLigne.son = await wait(heard, 30);
      await sleep(5000);
      const t = await read();
      Object.assign(report.horsLigne, { clics: t.clicks, crete: +t.peak.toFixed(3), avertissements: await run(`async () => [...document.querySelectorAll(".message, .sound-note")].map((e) => e.textContent)`), erreurs: await run("async () => window.__err") });
    } catch (e) {
      report.horsLigne = { ...report.horsLigne, echec: e.message.slice(0, 400) };
      process.exitCode = 1;
    }
  }

  await call("POST", `${session}/url`, { url: DEV });
  const got = await run(renderCode, phrases);
  if (existsSync(refFile)) {
    const ref = JSON.parse(readFileSync(refFile));
    report.ecartAvecChromium = Object.fromEntries(
      TESTED.map((n) => {
        const a = ref[n].levels;
        const b = got[n].levels;
        const d = a.map((v, i) => (v > -50 ? Math.abs(v - (b[i] ?? -100)) : 0)).filter((v, i) => a[i] > -50).sort((x, y) => x - y);
        return [n, { medianeDb: d[d.length >> 1], p95Db: +d[Math.floor(d.length * 0.95)].toFixed(2), crete: +got[n].peak.toFixed(3), creteChromium: +ref[n].peak.toFixed(3) }];
      }),
    );
  }
} catch (e) {
  report.echec = e.message.slice(0, 600);
  process.exitCode = 1;
} finally {
  if (session) await call("DELETE", session).catch(() => {});
  proc.kill();
  console.log(JSON.stringify(report, null, 1));
}
