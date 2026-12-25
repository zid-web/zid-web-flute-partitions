"""Réponses **simulées**, dont on connaît la vérité : le dépouillement doit dire oui, non, ou « on ne sait pas ».

    python3 -m unittest discover -s bench -p 'test_*.py'
"""
import unittest

import numpy as np

import depouillement as D
from ecoute import EXTRACTS, PAIRS


def crowd(n, means, seed=1, noise=0.8, real=False):
    """`n` personnes qui notent chaque version autour de sa vraie valeur."""
    g = np.random.default_rng(seed)
    pairs = PAIRS + ([("menuet", "R"), ("grace", "R")] if real else [])
    out = {}
    for k in range(n):
        bias, rows = g.normal(0, 0.3), []
        for i, (e, other) in enumerate(pairs):
            for v in ("C", other):
                r = {c: "" for c in D.CRITERIA} | {"paire": str(i), "position": "1", "extrait": e, "version": v, "pratique": "autre", "ecoute": "casque", "indices": "", "commentaire": ""}
                for c in [*EXTRACTS[e][1], "global"]:
                    r[c] = str(int(np.clip(round(means[v] + bias + g.normal(0, noise)), 1, 5)))
                rows.append(r)
        out["t", str(k)] = rows
    return out


class Depouillement(unittest.TestCase):
    def test_no_answer(self):
        self.assertIn("Aucune réponse", D.report({}))

    def test_good(self):
        text = D.report(crowd(12, {"A": 2, "B": 3, "C": 4.6}))
        self.assertIn("**Oui**", text)
        self.assertIn("0.9.0 préférée", text)
        self.assertNotIn("À améliorer", text)

    def test_better_than_before_but_still_a_computer(self):
        # battre l'ancienne version ne suffit pas
        text = D.report(crowd(12, {"A": 1.2, "B": 1.5, "C": 2.5}))
        self.assertIn("**Non**", text)
        self.assertIn("0.9.0 préférée", text)
        self.assertIn("À améliorer", text)

    def test_middling(self):
        self.assertIn("**Pas établi**", D.report(crowd(12, {"A": 3, "B": 3, "C": 3.5})))

    def test_too_few_even_if_perfect(self):
        text = D.report(crowd(9, {"A": 1, "B": 1, "C": 5}))
        self.assertIn("**Aucune conclusion**", text)
        self.assertNotIn("préférée", text)

    def test_real_flutist_is_the_yardstick(self):
        text = D.report(crowd(12, {"A": 2, "B": 3, "C": 3, "R": 4.6}, real=True))
        self.assertRegex(text, r"Écart de la 0\.9\.0 : -1,\d point")

    def test_same_versions_seldom_look_different(self):
        # 0.8.0 et 0.9.0 identiques : une préférence annoncée serait une erreur
        wrong = sum("0.9.0 préférée" in t or "moins bonne" in t for t in (D.report(crowd(12, {"A": 3, "B": 3, "C": 3}, seed)) for seed in range(60)))
        self.assertLessEqual(wrong, 9)


if __name__ == "__main__":
    unittest.main()
