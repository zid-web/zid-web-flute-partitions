#!/bin/bash
# Essai de l'application Mac construite avec `preparer-essai.mjs` : elle se pilote elle-même et écrit ses
# mesures. Deux passages : avec le réseau, puis tous les serveurs qu'elle peut appeler rendus injoignables.
#   bash bench/essai-mac.sh chemin/vers/Application.app
# Réussi seulement si toutes les étapes ont donné un résultat correct.
app="$1"
mkdir -p essai
sw_vers; uname -m
name=$(defaults read "$PWD/$app/Contents/Info" CFBundleExecutable)
system_profiler SPAudioDataType | head -20
failed=0
pass() { # $1 : nom du passage
  # dossier personnel à part : le résultat y est écrit sans demander l'accès à Téléchargements
  home="$PWD/essai/dossier-$1"; mkdir -p "$home/Downloads"
  HOME="$home" "$app/Contents/MacOS/$name" > "essai/journal-$1.txt" 2>&1 &
  pid=$!
  out="$home/Downloads/essai-flute.json"
  sleep 8
  osascript -e "tell application \"System Events\" to set frontmost of (first process whose unix id is $pid) to true" 2>&1
  for _ in $(seq 1 90); do
    grep -q '"fini": true' "$out" 2>/dev/null && break
    kill -0 $pid 2>/dev/null || break
    sleep 2
  done
  echo "===== passage : $1"
  cat "$out" 2>/dev/null || { echo "aucun résultat écrit"; tail -20 "essai/journal-$1.txt"; }
  echo
  ps -o pid,%cpu,rss,etime -p $pid
  ps -axo pid,%cpu,rss,comm | grep "WebKit.WebContent\|WebKit.GPU" | grep -v grep
  screencapture -x "essai/$1.png"
  kill -0 $pid 2>/dev/null && echo "toujours ouverte : oui" || { echo "PLANTÉE"; failed=1; }
  kill $pid 2>/dev/null; sleep 2
  python3 - "$out" "$1" <<'FIN' || failed=1
import json, sys
try:
    r = json.load(open(sys.argv[1]))
except Exception as e:
    sys.exit(f"ÉCHEC : pas de résultat ({e})")
s = r["etapes"]
bad = [x["nom"] for x in s if not x["ok"] or x.get("clics") or x.get("auDessusDe1") or x.get("avertissements") or x.get("alertes") or x.get("silencieuxApresStop") is False]
if not r.get("fini"): bad.append("essai interrompu")
if r["erreurs"]: bad.append(f"erreurs : {r['erreurs']}")
if sys.argv[2] == "hors-ligne" and "injoignable" not in str(s[0].get("catalogueEnLigne")): bad.append("le réseau n'était pas coupé")
sys.exit("ÉCHEC : " + " ; ".join(bad)) if bad else print("PASSAGE RÉUSSI")
FIN
}
pass en-ligne
# seuls serveurs autorisés à l'application (tauri.conf.json : catalogue ; mises à jour)
sudo cp /etc/hosts essai/hosts
for h in zid-web-flute-partitions.vercel.app github.com; do echo "0.0.0.0 $h" | sudo tee -a /etc/hosts > /dev/null; echo ":: $h" | sudo tee -a /etc/hosts > /dev/null; done
sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder; sleep 2
pass hors-ligne
sudo cp essai/hosts /etc/hosts; sudo dscacheutil -flushcache; sudo killall -HUP mDNSResponder
ls ~/Library/Logs/DiagnosticReports 2>/dev/null | grep -i "$name" && { echo "rapport de plantage trouvé"; failed=1; } || echo "aucun rapport de plantage"
exit $failed
