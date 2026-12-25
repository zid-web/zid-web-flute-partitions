#!/usr/bin/env python3
"""Dépouille le test à l'aveugle de plusieurs personnes (fichiers téléchargés depuis la page d'écoute).

    python3 bench/depouillement.py reponses/*.csv

Une personne = une voix : ses réponses sont d'abord résumées en un score entre −1 (toujours l'autre version)
et +1 (toujours la 0.9.0). Aucune conclusion sous 10 personnes, ni si l'écart peut venir du hasard
(test des rangs signés, seuil de 5 % partagé entre les 5 critères, et intervalle de confiance).
"""
import csv
import sys

import numpy as np
from scipy.stats import t as student, wilcoxon

MIN_PEOPLE = 10
CRITERIA = ("timbre", "attaques", "liaisons", "nuances", "impression")
OTHERS = {"A": "ancien moteur", "B": "version 0.8.0"}


def person(path):
    """Score moyen par version adverse et par critère, et nombre de paires jugées."""
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f, delimiter=";"))
    out = {}
    for other in OTHERS:
        mine = [r for r in rows if {r["extrait1"], r["extrait2"]} == {"C", other}]
        for c in CRITERIA:
            if c == "impression":
                # écart de notes (1 à 5), ramené entre −1 et +1
                s = [(int(r["note1"]) - int(r["note2"])) * (1 if r["extrait1"] == "C" else -1) / 4 for r in mine]
            else:
                s = [{"C": 1, "=": 0, other: -1}[r[c]] for r in mine]
            out[other, c] = float(np.mean(s)) if s else np.nan
    return out, len(rows)


def verdict(scores):
    s = np.array([v for v in scores if not np.isnan(v)])
    n = len(s)
    if n < 2:
        return f"{s.mean() if n else float('nan'):+.2f}", "une seule personne : aucune conclusion"
    half = student.ppf(0.975, n - 1) * s.std(ddof=1) / np.sqrt(n)
    p = wilcoxon(s).pvalue if np.any(s) else 1.0
    text = f"{s.mean():+.2f} [{s.mean() - half:+.2f} ; {s.mean() + half:+.2f}], p = {p:.3f}"
    if n < MIN_PEOPLE:
        return text, f"{n} personnes sur {MIN_PEOPLE} : trop tôt pour conclure"
    if p > 0.05 / len(CRITERIA) or abs(s.mean()) <= half:
        return text, "préférence fragile : pas de conclusion"
    return text, "0.9.0 préférée" if s.mean() > 0 else "0.9.0 moins bonne"


def main(paths):
    people = [person(p) for p in paths]
    print(f"{len(people)} personne(s), {sum(n for _, n in people)} paires jugées")
    for i, (_, n) in enumerate(people):
        if n < 20:
            print(f"  attention : {paths[i]} ne contient que {n} paires sur 20")
    for other, title in OTHERS.items():
        print(f"\n0.9.0 contre {title} (−1 = toujours l'autre, +1 = toujours la 0.9.0)")
        for c in CRITERIA:
            text, end = verdict([s[other, c] for s, _ in people])
            print(f"  {c:11} {text:42} {end}")


if __name__ == "__main__":
    main(sys.argv[1:]) if len(sys.argv) > 1 else sys.exit(__doc__)
