// Ajoute le pilote et l'analyseur de son à la page, pour l'essai de l'application Mac seulement
// (workflow Release avec `essai`). En fichiers séparés : l'application refuse les scripts en ligne.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const tap = readFileSync("bench/tap.js", "utf8");
mkdirSync("public/essai", { recursive: true });
writeFileSync("public/essai/worklet.js", tap.match(/const code = `([\s\S]*?)`;/)[1]);
writeFileSync("public/essai/tap.js", `window.__tapUrl = "/essai/worklet.js";\n${tap}`);
copyFileSync("bench/pilote-mac.js", "public/essai/pilote.js");
const page = readFileSync("index.html", "utf8");
if (!page.includes("/essai/")) writeFileSync("index.html", page.replace("</head>", '  <script src="/essai/tap.js"></script>\n    <script src="/essai/pilote.js"></script>\n  </head>'));
