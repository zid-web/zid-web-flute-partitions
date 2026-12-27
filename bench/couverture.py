#!/usr/bin/env python3
"""Les défauts connus de la 0.9.0 (RESULTATS.md) s'entendent-ils dans les extraits du test d'écoute ?

    python3 bench/couverture.py rendus/ecoute/C

Un défaut est représenté si un extrait joue les mêmes notes **avec les mêmes prises** que la mesure. Pour
les liaisons, le défaut est aussi mesuré de nouveau dans l'extrait (`liaisons.py`).
"""
import json
import sys
from pathlib import Path

import liaisons as L
from measure import load, name

# (défaut, critère d'écoute, première note, prise, seconde note, prise) ; seconde note absente : note isolée
# seuils du témoin vibré sans liaison (RESULTATS.md)
LIMITS = {"niveau": ("niveau", 1.41), "continuité": ("creux", 5.13), "attaque": ("attaque", 4.47), "vibrato": ("vibrato", 0.28)}
SLURS = [
    ("double attaque, niveau", 64, "Mi4", 62, "Do4"), ("niveau", 62, "Mi4", 65, "Mi4"), ("niveau", 74, "Mi5", 62, "Do4"),
    ("niveau", 74, "Do5", 75, "Mi5"), ("double attaque", 69, "La4", 71, "Do5"), ("timbre", 61, "Do4", 62, "Mi4"),
    ("double attaque, niveau", 86, "Mi6", 74, "Mi5"), ("rupture du vibrato", 79, "La5", 91, "La6"),
    ("rupture de continuité", 86, "Mi6", 84, "Do6"), ("continuité, double attaque", 88, "Mi6", 84, "Do6"),
    ("rupture du vibrato", 84, "Do6", 87, "Mi6"), ("double attaque", 84, "Do6", 93, "La6"),
    ("rupture de continuité", 91, "La6", 84, "Do6"), ("rupture du vibrato", 96, "Do7", 84, "Do6"),
]
NOTES = [
    ("durée trop longue (+33 ms)", 78, "Mi5 p tenue"), ("son restant avant la note suivante", 72, "Do5 mp détachée"),
    ("détachée remplacée par une prise tenue", 64, "Mi4 mf tenue"), ("bruit de fond de la prise", 60, "Do4 p tenue"),
    ("bruit de fond de la prise", 64, "Mi4 p tenue"), ("brillance f / p", 88, "Mi6 f tenue"), ("brillance f / p", 91, "La6 f tenue"),
    ("brillance f / p", 93, "La6 f tenue"), ("mezzo-piano simulé", 69, "La4 mf tenue vibrée prise 1 (nuance simulée"),
    ("forte vibré simulé", 79, "La5 mf tenue vibrée prise 1 (nuance simulée"),
]


def main(folder):
    played = {}
    for f in sorted(Path(folder).glob("*.json")):
        d = json.loads(f.read_text())
        played[f.stem] = list(zip(d["notes"], (t["source"].removeprefix("VSCO ") for t in d["takes"])))
    missing = 0
    print("| Défaut relevé | Où il s'entend | Mesuré dans l'extrait | Dépasse encore le témoin ? |\n|---|---|---|---|")
    for what, a, ta, b, tb in SLURS:
        found = []
        for part, seq in played.items():
            for (n, s), (m, u) in zip(seq, seq[1:]):
                if n.get("slurred") and (n["midi"], m["midi"]) == (a, b) and s.startswith(ta + " ") and u.startswith(tb + " "):
                    x, _, lead = load(folder, part)
                    j = L.junction(x, a, b, lead + m["start"]) if min(n["duration"], m["duration"]) >= 0.45 else None
                    again = [k for k, (key, limit) in LIMITS.items() if j and k in what and j[key] > limit]
                    asked = [k for k in LIMITS if k in what]
                    say = "–" if not j or not asked else "oui : " + ", ".join(again) if again else "non, pas ici"
                    found.append((part, say, f"niveau {j['niveau']:.1f} dB, creux {j['creux']:.1f}, attaque {j['attaque']:.1f}, vibrato {j['vibrato']:.2f}" if j else "note trop brève"))
        missing += not found
        print(f"| {what} : {name(a)} → {name(b)} | {', '.join(dict.fromkeys(p for p, *_ in found)) or '**ABSENT**'} | {found[0][2] if found else '–'} | {found[0][1] if found else '–'} |")
    for what, m, take in NOTES:
        detached = "durée" in what or "détachée" in what or "restant" in what
        parts = [p for p, seq in played.items() if any(n["midi"] == m and s.startswith(take) and ("gate" in n or not detached) for n, s in seq)]
        missing += not parts
        print(f"| {what} : {name(m)} ({take.split(' (')[0]}) | {', '.join(parts) or '**ABSENT**'} | – | – |")
    print("| timbre changeant (flux spectral) : gamme lente | gamme | – | – |")
    sys.exit(f"{missing} défaut(s) absent(s) des extraits" if missing else print("\nTous les défauts relevés sont représentés."))


if __name__ == "__main__":
    main(sys.argv[1])
