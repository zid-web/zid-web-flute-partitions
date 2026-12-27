#!/usr/bin/env python3
"""Test d'écoute à l'aveugle : une page autonome, et sa clé à part.

    node bench/render.mjs <adresse> A|B rendus/ecoute/<A|B|C> ecoute      # pour chaque version
    python3 bench/ecoute.py rendus/ecoute sortie/ [--vrai dossier]

Sons au même volume perçu (UIT-R BS.1770, vérifié après compression), même départ, même longueur, sans
nom de version dans la page ni dans les réponses : seulement des codes tirés au hasard. La clé
(`bench/cles/<test>.json`) reste dans le dépôt ; ne pas l'ouvrir avant d'avoir répondu.
--vrai : enregistrements d'un vrai flûtiste (`menuet.wav`, `habanera.wav`, `grace.wav`…, même phrase), glissés
dans le test sans être annoncés. Ils disent quelle note obtient un vrai flûtiste dans ces conditions.
"""
import argparse
import base64
import json
import secrets
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

import measure as M
from livraison import loudness

LOUDNESS = -23.0
NUANCES = ["nuance_p", "nuance_mf", "nuance_f"]
# extrait : (consigne montrée, critères jugés en plus du réalisme global)
EXTRACTS = {
    "menuet": ("Menuet en sol, Petzold. Début du morceau.", ["attaques"]),
    "habanera": ("Habanera de Carmen, d'après Bizet. Le thème.", ["attaques", "liaisons"]),
    "contraste": ("Fantaisie sur Carmen, Borne. Très doux, puis très fort.", ["nuance_p", "nuance_f"]),
    "variation": ("Fantaisie sur Carmen, Borne. Une variation rapide.", ["attaques", "liaisons"]),
    "grace": ("Amazing Grace. Mélodie lente et liée.", ["timbre", "liaisons", "vibrato"]),
    "nuances": ("La même phrase trois fois : piano, mezzo-forte, forte.", NUANCES),
    "aigu": ("La même phrase aiguë deux fois : piano, puis forte.", ["timbre", "nuance_p", "nuance_f"]),
    "grave": ("Notes graves : doux, fort, puis cinq notes liées.", ["timbre", "liaisons"]),
    "tenues": ("Quatre notes tenues : mezzo-piano, mezzo-forte, forte, mezzo-forte.", ["timbre", "vibrato"]),
    "liaisons-medium": ("Notes liées deux par deux, grave et médium.", ["liaisons", "vibrato"]),
    "liaisons-aigu": ("Notes liées deux par deux, médium et aigu.", ["liaisons", "vibrato"]),
    "detachees": ("Notes courtes : piano, mezzo-forte, puis forte.", ["attaques", *NUANCES]),
    "gamme": ("Gamme lente et liée.", ["timbre", "liaisons"]),
}
# 0.9.0 contre 0.8.0 partout ; contre l'ancien moteur sur l'essentiel ; deux fois contre elle-même (contrôle)
PAIRS = [(e, "B") for e in EXTRACTS] + [(e, "A") for e in ("menuet", "habanera", "grace", "nuances", "tenues")] + [(e, "C") for e in ("grace", "habanera")]


def trimmed(x, length=None):
    """Coupe avant le premier son (−40 dB sous le plus fort) : sinon le retard propre à un moteur le trahirait."""
    e = M.env(x)
    first = int((np.nonzero(e > e.max() * 0.01)[0][0] * 0.002 - 0.05) * M.R)
    x = x[max(0, first) :] if first >= 0 else np.vstack([np.zeros((-first, 2)), x])
    if length:
        x = np.vstack([x, np.zeros((max(0, length - len(x)), 2))])[:length]
    x = x.copy()
    x[:220] *= np.linspace(0, 1, 220)[:, None]
    tail = min(len(x), 13230)
    x[-tail:] *= np.linspace(1, 0, tail)[:, None]
    return x


def decode(source, data=None):
    p = subprocess.run(["ffmpeg", "-v", "error", "-i", str(source), "-f", "f32le", "-ac", "2", "-ar", str(M.R), "-"], input=data, check=True, capture_output=True)
    return np.frombuffer(p.stdout, "<f4").reshape(-1, 2).astype(float)


def encode(job):
    where, x = job
    gain = 10 ** ((LOUDNESS - loudness(x)) / 20)
    for _ in range(2):  # la compression change un peu le volume : on corrige puis on vérifie
        y = x * gain
        assert np.abs(y).max() < 0.95, f"{where} : trop de crête pour ce volume"
        mp3 = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ac", "2", "-ar", str(M.R), "-i", "-", "-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", "-"], input=y.astype("<f4").tobytes(), check=True, capture_output=True).stdout
        got = loudness(decode("pipe:0", mp3))
        gain *= 10 ** ((LOUDNESS - got) / 20)
    return where, base64.b64encode(mp3).decode(), got


def main():
    a = argparse.ArgumentParser()
    a.add_argument("rendus", type=Path)
    a.add_argument("sortie", type=Path)
    a.add_argument("--vrai", type=Path)
    a = a.parse_args()
    a.sortie.mkdir(parents=True, exist_ok=True)
    jobs, real = [], []
    for e in EXTRACTS:
        length = None
        for v in "CBA":
            if v == "A" and (e, "A") not in PAIRS:
                continue
            x = trimmed(M.load(str(a.rendus / v), e)[0], length)
            length = length or len(x)
            jobs.append(((e, v), x))
        if a.vrai:
            for f in a.vrai.glob(e + ".*"):
                jobs.append(((e, "R"), trimmed(decode(f))))
                real.append((e, "R"))
    with ProcessPoolExecutor(4) as pool:
        done = list(pool.map(encode, jobs))
    levels = [l for *_, l in done]
    assert max(levels) - min(levels) < 0.1, "volumes inégaux"
    order = [w for w, *_ in done]
    secrets.SystemRandom().shuffle(order)
    sounds = {w: s for w, s, _ in done}
    test = secrets.token_hex(3)
    key, pairs = {}, []
    for e, other in PAIRS + real:
        codes = []
        for v in ("C", other):
            code = secrets.token_hex(3)
            key[code] = {"extrait": e, "version": v}
            codes.append([code, order.index((e, v))])
        # le premier des deux n'est pas toujours le même : l'ordre du fichier ne dit rien
        secrets.SystemRandom().shuffle(codes)
        pairs.append({"titre": EXTRACTS[e][0], "criteres": EXTRACTS[e][1], "sons": codes, "groupe": list(EXTRACTS).index(e)})
    secrets.SystemRandom().shuffle(pairs)
    page = Path(__file__).with_name("ecoute.html").read_text()
    data = {"test": test, "paires": pairs, "sons": [sounds[w] for w in order]}
    out = a.sortie / "ecoute-a-l-aveugle.html"
    out.write_text(page.replace("/*DONNEES*/null", json.dumps(data, ensure_ascii=False)))
    keys = Path(__file__).with_name("cles")
    keys.mkdir(exist_ok=True)
    (keys / f"{test}.json").write_text(json.dumps({"test": test, "paires": len(pairs), "codes": key}, ensure_ascii=False, indent=1) + "\n")
    print(f"test {test} : {len(pairs)} paires, {len(done)} sons, volume {min(levels):.2f} à {max(levels):.2f} LUFS, {out.stat().st_size / 1e6:.0f} Mo ; vrais enregistrements : {len(real)}")


if __name__ == "__main__":
    main()
