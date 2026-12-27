#!/usr/bin/env python3
"""Dépouille le test d'écoute de plusieurs personnes (fichiers téléchargés depuis la page).

    python3 bench/depouillement.py reponses/*.csv [--rapport bench/RAPPORT.md]

Règles fixées avant la première réponse, à ne pas changer après :
- une personne = une voix : ses notes sont d'abord réunies en une moyenne par critère, chaque extrait comptant autant ;
- aucune conclusion sous 10 personnes ;
- satisfaisant : moyenne ≥ 3,5 et bas de l'intervalle à 95 % > 3 ; insuffisant : moyenne < 3 ; sinon incertain ;
- « on croit entendre un flûtiste » : moyenne du réalisme global ≥ 4 sur les morceaux, bas de l'intervalle > 3,5 ;
- comparaison entre versions : rangs signés, seuil de 5 % partagé entre les 8 critères.
Une version n'est jamais déclarée bonne seulement parce qu'elle bat l'ancienne.
"""
import argparse
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import t as student, wilcoxon

MIN_PEOPLE = 10
CRITERIA = {"timbre": "Timbre", "attaques": "Attaques", "liaisons": "Liaisons", "vibrato": "Vibrato", "nuance_p": "Nuance piano",
            "nuance_mf": "Nuance mezzo-forte", "nuance_f": "Nuance forte", "global": "Réalisme global"}
MUSIC = ("menuet", "habanera", "contraste", "variation", "grace")
NAMES = {"B": "version 0.8.0", "A": "ancien moteur"}
# ce que les mesures laissent attendre, si un critère est jugé insuffisant
CAUSES = {
    "timbre": "prises différentes d'une note à l'autre (Do♯4 → Ré4, 21 liaisons sur 40) : enregistrer au moins Ré4, et plus de hauteurs",
    "attaques": "sous Sol4, et une fois sur quatre au-dessus, une prise tenue remplace la détachée : enregistrer des détachées graves, et piano à Mi5 et Mi6",
    "liaisons": "aucune liaison enregistrée, passage fondu de 21 ms : enregistrer de vrais intervalles liés, de la seconde à la quinte",
    "vibrato": "vibrato enregistré en mezzo-forte seulement, absent des tenues piano et forte : enregistrer des tenues vibrées p et f",
    "nuance_p": "tenues piano sans vibrato, bruit de fond de Do4 et Mi4 : refaire ces prises",
    "nuance_mf": "prises mezzo-forte : voir quels extraits sont en cause",
    "nuance_f": "forte vibré simulé, brillance f/p nulle au-dessus de Do♯6 : enregistrer des tenues vibrées forte",
    "global": "voir les critères ci-dessus et les indices cochés (respiration, rythme trop régulier, phrase sans intention : le jeu, pas le son)",
}
fr = lambda v, sign="": f"{round(v, 1) + 0.0:{sign if round(v, 1) else ''}.1f}".replace(".", ",")


def read(paths, keys):
    """[{personne, extrait, version, critère: note…}] ; la dernière réponse d'une même personne remplace les autres."""
    codes = {}
    for k in sorted(Path(keys).glob("*.json")):
        codes.update(json.loads(k.read_text())["codes"])
    people = {}
    for p in paths:
        with open(p, encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f, delimiter=";"))
        unknown = [r["code"] for r in rows if r["code"] not in codes]
        if unknown or not rows:
            raise SystemExit(f"{p} : {'codes inconnus, clé du test absente' if unknown else 'fichier vide'}")
        people[rows[0]["test"], rows[0]["personne"]] = [{**r, **codes[r["code"]]} for r in rows]
    return people


def score(rows, version, criterion, extracts=None):
    by = defaultdict(list)
    for r in rows:
        if r["version"] == version and r[criterion] and (extracts is None or r["extrait"] in extracts):
            by[r["extrait"]].append(int(r[criterion]))
    return float(np.mean([np.mean(v) for v in by.values()])) if by else np.nan


def interval(s):
    s = np.array([v for v in s if not np.isnan(v)])
    n = len(s)
    half = student.ppf(0.975, n - 1) * s.std(ddof=1) / np.sqrt(n) if n > 1 else np.nan
    return s.mean() if n else np.nan, half, n


def judged(s, good=3.5, low=3.0):
    m, half, n = interval(s)
    if n < MIN_PEOPLE:
        return "trop peu de réponses"
    return "satisfaisant" if m >= good and m - half > low else "insuffisant" if m < 3 else "incertain"


def difference(rows, other, criterion):
    """Écart moyen 0.9.0 − autre, seulement entre extraits entendus dans la même paire."""
    d = []
    for pair in {r["paire"] for r in rows}:
        two = {r["version"]: r for r in rows if r["paire"] == pair}
        if set(two) == {"C", other} and two["C"][criterion]:
            d.append(int(two["C"][criterion]) - int(two[other][criterion]))
    return float(np.mean(d)) if d else np.nan


def compared(d):
    m, half, n = interval(d)
    if n < MIN_PEOPLE:
        return "trop peu de réponses"
    d = [v for v in d if not np.isnan(v)]
    p = wilcoxon(d).pvalue if np.any(d) else 1.0
    if p > 0.05 / len(CRITERIA) or abs(m) <= half:
        return "pas de différence établie"
    return "0.9.0 préférée" if m > 0 else "0.9.0 moins bonne"


def control(rows):
    """Écart moyen entre deux notes du même son (paires de contrôle)."""
    d = []
    for pair in {r["paire"] for r in rows}:
        a, *b = [r for r in rows if r["paire"] == pair]
        if b and a["version"] == b[0]["version"]:
            d += [abs(int(a[c]) - int(b[0][c])) for c in CRITERIA if a[c]]
    return float(np.mean(d)) if d else np.nan


def report(people):
    if not people:
        return "**Aucune réponse recueillie.** Rien ne peut être dit du réalisme musical de la 0.9.0."
    all_rows = list(people.values())
    who = Counter(r[0]["pratique"] for r in all_rows)
    gear = Counter(r[0]["ecoute"] for r in all_rows)
    out = [f"{len(people)} personne(s) : " + ", ".join(f"{n} {k}" for k, n in who.items()) + ". Écoute : " + ", ".join(f"{n} {k}" for k, n in gear.items()) + "."]
    for (_, person), rows in people.items():
        if (n := len({r["paire"] for r in rows})) < 20:
            out.append(f"- Attention : la personne {person} n'a jugé que {n} paires.")
    gaps = [control(r) for r in all_rows]
    shaky = sum(g > 1 for g in gaps)
    out.append(f"\nContrôle (le même son présenté deux fois) : écart moyen de {fr(np.nanmean(gaps))} point ; {shaky} personne(s) au-delà de 1 point, donc peu sûre(s).")

    real = [score(r, "C", "global", MUSIC) for r in all_rows]
    m, half, n = interval(real)
    truth = [score(r, "R", "global", MUSIC) for r in all_rows]
    out.append("\n### Entend-on un flûtiste ?\n")
    out.append(f"Réalisme global de la 0.9.0 sur les cinq morceaux : **{fr(m)} sur 5**" + (f" (intervalle {fr(m - half)} à {fr(m + half)})" if n > 1 else "") + ".")
    end = judged(real, 4.0, 3.5)
    out.append({"satisfaisant": "**Oui** : les auditeurs croient plutôt entendre un flûtiste.", "insuffisant": "**Non** : les auditeurs reconnaissent plutôt un ordinateur.",
                "incertain": "**Pas établi** : l'impression d'un vrai flûtiste n'est pas acquise.", "trop peu de réponses": f"**Aucune conclusion** : {n} personne(s) sur les {MIN_PEOPLE} nécessaires."}[end])
    if np.isnan(truth).all():
        out.append("Aucun vrai flûtiste n'était glissé dans le test : on ignore quelle note il aurait reçue.")
    else:
        gap = [difference(r, "R", "global") for r in all_rows]
        g, h, k = interval(gap)
        out.append(f"Un vrai flûtiste, caché dans le test, obtient {fr(interval(truth)[0])} sur 5. Écart de la 0.9.0 : {fr(g, '+')} point" + (f" (intervalle {fr(g - h, '+')} à {fr(g + h, '+')})" if k > 1 else "") + ".")

    out.append("\n### Notes par critère (1 à 5)\n\n| Critère | 0.9.0 | Intervalle à 95 % | Jugement | Contre 0.8.0 | Contre l'ancien moteur |\n|---|---|---|---|---|---|")
    weak = []
    for c, label in CRITERIA.items():
        s = [score(r, "C", c) for r in all_rows]
        m, half, n = interval(s)
        cells = []
        for other in NAMES:
            d = [difference(r, other, c) for r in all_rows]
            cells.append("–" if np.isnan(d).all() else f"{fr(interval(d)[0], '+')}, {compared(d)}")
        out.append(f"| {label} | {fr(m)} | {f'{fr(m - half)} à {fr(m + half)}' if n > 1 else '–'} | {judged(s)} | {cells[0]} | {cells[1]} |")
        if judged(s) in ("insuffisant", "incertain"):
            weak.append((m, c))

    extracts = list(dict.fromkeys(r["extrait"] for rows in all_rows for r in rows))
    cells = sorted((interval([score(r, "C", c, (e,)) for r in all_rows])[0], e, c) for e in extracts for c in CRITERIA if any(r["extrait"] == e and r[c] for r in all_rows[0]))
    out.append("\n### Points les plus faibles\n\n| Extrait | Critère | Note de la 0.9.0 |\n|---|---|---|")
    out += [f"| {e} | {CRITERIA[c].lower()} | {fr(m)} |" for m, e, c in cells[:8]]
    tells = Counter(k for rows in all_rows for r in rows if r["version"] == "C" for k in r["indices"].split())
    if tells:
        out.append("\nCe qui ne sonne pas naturel dans la 0.9.0 : " + ", ".join(f"{k} ({n})" for k, n in tells.most_common()) + ".")
    if len(who) > 1:
        out.append("\nRéalisme global selon la pratique : " + ", ".join(f"{k} {fr(np.nanmean([score(r, 'C', 'global', MUSIC) for r in all_rows if r[0]['pratique'] == k]))}" for k in who) + ".")
    if weak:
        out.append("\n### À améliorer, du plus faible au moins faible\n")
        out += [f"{i}. **{CRITERIA[c]}** ({fr(m)}) : {CAUSES[c]}." for i, (m, c) in enumerate(sorted(weak), 1)]
    notes = [(rows, r) for rows in all_rows for r in rows if r["commentaire"]]
    if notes:
        out.append("\n### Commentaires, tels quels\n")
        for rows, r in notes:
            both = " / ".join(f"extrait {x['position']} = {x['version']}" for x in rows if x["paire"] == r["paire"])
            out.append(f"- {r['extrait']} ({both}) : « {' '.join(r['commentaire'].split())} »")
    return "\n".join(out)


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("reponses", nargs="*")
    a.add_argument("--rapport", type=Path, help="remplace la partie 3 de ce rapport")
    a.add_argument("--cles", default=Path(__file__).with_name("cles"))
    a = a.parse_args()
    text = report(read(a.reponses, a.cles))
    print(text)
    if a.rapport:
        start, end = "<!-- ECOUTE : écrit par depouillement.py -->", "<!-- FIN ECOUTE -->"
        r = a.rapport.read_text()
        a.rapport.write_text(r[: r.index(start) + len(start)] + "\n" + text + "\n" + r[r.index(end) :])


if __name__ == "__main__":
    main()
