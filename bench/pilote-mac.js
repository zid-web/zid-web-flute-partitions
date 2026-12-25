// Essai seulement (ajouté par `preparer-essai.mjs`, jamais livré) : appuie sur les vrais boutons de
// l'application Mac, de l'intérieur, et écrit ses mesures avec la commande native `save_backup`.
(() => {
  const report = { etapes: [], erreurs: [] };
  addEventListener("error", (e) => report.erreurs.push(String(e.message)));
  addEventListener("unhandledrejection", (e) => report.erreurs.push(String(e.reason)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const save = () => window.__TAURI_INTERNALS__.invoke("save_backup", { name: "essai-flute.json", content: JSON.stringify(report, null, 1) });
  const until = async (what, seconds, label) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(50)) {
      const v = await what();
      if (v) return v;
    }
    throw new Error("attente dépassée : " + label);
  };
  const button = (t) => [...document.querySelectorAll("button")].find((b) => b.textContent.includes(t) && !b.disabled);
  const press = async (t, seconds = 40) => (await until(() => button(t), seconds, "bouton " + t)).click();
  const card = (t) => until(() => [...document.querySelectorAll(".card")].find((c) => c.textContent.includes(t)), 40, "carte " + t);
  const tap = (m = "") => window.__tap.read(m);
  const heard = () => until(async () => window.__tap && (await tap()).first > 0, 30, "premier son");
  const step = async (name, run) => {
    const t0 = performance.now();
    let result;
    try {
      result = { ok: true, ...(await run()) };
    } catch (e) {
      result = { ok: false, erreur: String(e.message ?? e), boutons: [...document.querySelectorAll("button")].map((b) => b.textContent.trim()).slice(0, 25), contexte: window.__tap?.ctx.state };
    }
    report.etapes.push({ nom: name, secondes: +((performance.now() - t0) / 1000).toFixed(1), ...result });
    await save();
  };
  const run = async () => {
    await step("réseau", async () => {
      const net = await fetch("https://zid-web-flute-partitions.vercel.app/scores/catalog.json", { cache: "no-store" }).then((r) => r.status, (e) => "injoignable : " + e.message);
      return { catalogueEnLigne: net, navigateur: navigator.userAgent };
    });
    await step("banque : les prises se chargent et se décodent", async () => {
      const root = "samples/flute-vsco/";
      const rows = await (await fetch(root + "library.json")).json();
      const list = rows.takes ?? rows;
      const files = [...new Set(list.map((r) => r.file ?? r.id))];
      const ctx = new OfflineAudioContext(2, 1, 44100);
      let read = 0;
      for (const f of files) {
        const b = await ctx.decodeAudioData(await (await fetch(root + f)).arrayBuffer());
        if (b.duration > 0.05 && b.numberOfChannels === 2) read++;
      }
      if (read !== files.length) throw new Error(`${read} prises lues sur ${files.length}`);
      return { prises: read };
    });
    await step("écran Ma flûte : banque affichée", async () => {
      await press("Ma flûte");
      const facts = await until(() => document.querySelector(".flute-bank .bank-facts")?.textContent, 20, "description de la banque");
      const alerts = [...document.querySelectorAll(".flute-bank .message.error")].map((e) => e.textContent);
      await (await until(() => button("Bibliothèque") ?? button("Retour"), 10, "retour")).click();
      return { description: facts.slice(0, 200), alertes: alerts };
    });
    await step("lecture d'un morceau entier", async () => {
      const c = await card("Menuet");
      (c.matches("button") ? c : (c.querySelector("button, a, h3, h2") ?? c)).click();
      await press("Écouter");
      await heard();
      const t0 = performance.now();
      await until(() => !button("Stop") && button("Écouter"), 100, "fin du morceau");
      const t = await tap();
      return { dureeS: Math.round((performance.now() - t0) / 1000), etat: __tap.ctx.state, frequence: t.rate, clics: t.clicks, crete: +t.peak.toFixed(3), auDessusDe1: t.over, plusLongSilenceMs: Math.round((t.maxGap / t.rate) * 1000), avertissements: [...document.querySelectorAll(".message, .sound-note")].map((e) => e.textContent) };
    });
    await step("arrêt, puis 5 relances", async () => {
      const delays = [];
      let clicks = 0;
      for (let i = 0; i < 5; i++) {
        if (button("Stop")) await press("Stop");
        await sleep(2500);
        await tap("reset");
        const b = await until(() => button("Écouter"), 20, "bouton Écouter");
        const t0 = __tap.ctx.currentTime;
        b.click();
        await heard();
        delays.push(Math.round(((await tap()).first - t0) * 1000));
        await sleep(800);
        clicks += (await tap()).clicks;
      }
      await press("Stop");
      await sleep(3000);
      await tap("reset");
      await sleep(1000);
      return { delaisMs: delays, clics: clicks, silencieuxApresStop: (await tap()).peak < 1e-3 };
    });
    report.fini = true;
    await save();
  };
  addEventListener("load", () => setTimeout(() => void run(), 3000));
})();
