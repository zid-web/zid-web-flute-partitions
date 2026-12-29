#!/usr/bin/env python3
"""Comment joue un vrai flûtiste ? Mesure des phrases enregistrées, puis des mêmes notes jouées par le moteur.

    python3 bench/phrases_reelles.py dossier-philharmonia/            # phrases « legato » et « tenuto »
    python3 bench/phrases_reelles.py dossier/ --notes notes.json      # notes relevées, à rendre par render.mjs
    python3 bench/phrases_reelles.py --rendus rendus/reel             # le même relevé sur nos rendus

Les phrases viennent du zip Philharmonia de l'utilisateur : elles servent à mesurer, jamais à être distribuées.
"""
import argparse
import json
import re
import subprocess
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

R, H = 22050, 0.005
LAGS = 121


def pitch(x):
    """Hauteur (MIDI) toutes les 5 ms, par autocorrélation normalisée (YIN)."""
    w, out = 1200, []
    for i in range(0, len(x) - 2 * w, int(H * R)):
        s = x[i : i + 2 * w]
        if np.sqrt((s**2).mean()) < 0.004:
            out.append(np.nan)
            continue
        r = np.fft.irfft(np.conj(np.fft.rfft(s[:w], 4096)) * np.fft.rfft(s, 4096), 4096)[:LAGS]
        c = np.concatenate([[0], np.cumsum(s**2)])
        d = c[w] + c[w : w + LAGS] - c[:LAGS] - 2 * r
        n = np.ones(LAGS)
        n[1:] = d[1:] * np.arange(1, LAGS) / np.maximum(np.cumsum(d[1:]), 1e-9)
        k = next((k for k in range(8, LAGS - 1) if n[k] < 0.2 and n[k] <= n[k + 1] and n[k] <= n[k - 1]), None)
        if k is None:
            out.append(np.nan)
            continue
        a, b, e = n[k - 1 : k + 2]
        out.append(69 + 12 * np.log2(R / (k + 0.5 * (a - e) / (a - 2 * b + e + 1e-12)) / 440))
    return np.array(out)


def levels(x, win=0.012):
    w = int(win * R)
    c = np.concatenate([[0], np.cumsum(x**2)])
    i = np.minimum((np.arange(int(len(x) / R / H)) * H * R).astype(int), len(x) - w - 1)
    return 10 * np.log10((c[i + w] - c[i]) / w + 1e-9)


def read(path):
    if path.suffix == ".f32":
        x = np.fromfile(path, "<f4").reshape(-1, 2)
        i = np.arange(0, len(x) - 1, 2)
        return ((x[i] + x[i + 1]) / 2).astype(float)
    p = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "2", "-ar", str(R), "-"], check=True, capture_output=True)
    return np.frombuffer(p.stdout, "<f4").reshape(-1, 2).astype(float)


def study(path):
    st = read(path)
    m, e = pitch(st.mean(1)), None
    # énergie des deux voies (une somme mono annulerait des harmoniques)
    e = 10 * np.log10(sum(10 ** (levels(st[:, c]) / 10) for c in (0, 1)))
    q, notes, i = np.round(m), [], 0
    while i < len(q):
        j = i
        while j < len(q) and q[j] == q[i]:
            j += 1
        if j - i >= 20:
            notes.append((i, j, int(q[i])))
        i = max(j, i + 1)
    # la fenêtre de hauteur est centrée ~55 ms après son début
    shift = int(0.045 / H)
    notes = [(a + shift, b + shift, n) for a, b, n in notes]
    mid = [np.median(e[a + (b - a) // 4 : b - (b - a) // 4]) for a, b, _ in notes]
    slurs, shapes, slope, steps = [], [], [], []
    for k, (a, b, n) in enumerate(notes):
        if 0.15 <= (b - a) * H <= 0.6:
            t = np.linspace(a, b - 1, 11).astype(int)
            shapes.append([e[max(0, v - 2) : v + 3].mean() - mid[k] for v in t])
        if k + 1 < len(notes) and 0 <= notes[k + 1][0] - b <= 14:
            c, d, o = notes[k + 1]
            z = e[b - 8 : c + 8]
            line = np.linspace(mid[k], mid[k + 1], len(z))
            slurs.append((min(0, float((z - line).min())), float((z - line < -3).sum() * H * 1000), abs(o - n)))
            slope.append((o - n, mid[k + 1] - mid[k]))
            steps.append((notes[k + 1][0] - a) * H)
    return {"nom": path.stem, "notes": [[n, round((a) * H, 3), round((notes[k + 1][0] - a if k + 1 < len(notes) and notes[k + 1][0] - b < 40 else b - a) * H, 3)] for k, (a, b, n) in enumerate(notes)],
            "slurs": slurs, "shapes": shapes, "slope": slope, "steps": [s for s in steps if 0.2 < s < 0.45]}


def show(title, data):
    s = np.array([v for d in data for v in d["slurs"]])
    p = np.array([v for d in data for v in d["slope"]])
    t = [np.std(d["steps"]) / np.mean(d["steps"]) for d in data if len(d["steps"]) > 5]
    print(f"\n{title} : {len(data)} phrases, {sum(len(d['notes']) for d in data)} notes, {len(s)} passages")
    q = lambda v: " / ".join(f"{x:.1f}" for x in np.percentile(v, [25, 50, 75]))
    print(f"  creux au passage (dB, quartiles)  {q(s[:, 0])} ; sous −3 dB pendant {np.median(s[:, 1]):.0f} ms (médiane)")
    for lo, hi in ((1, 2), (3, 5), (6, 12)):
        w = s[(s[:, 2] >= lo) & (s[:, 2] <= hi)]
        if len(w):
            print(f"    intervalle {lo}–{hi} demi-tons : creux {np.median(w[:, 0]):.1f} dB, {np.median(w[:, 1]):.0f} ms ({len(w)})")
    print(f"  volume selon la hauteur : {(p[:, 0] * p[:, 1]).sum() / (p[:, 0] ** 2).sum():+.2f} dB par demi-ton (corrélation {np.corrcoef(p.T)[0, 1]:.2f})")
    print(f"  irrégularité des durées : {100 * np.median(t):.0f} %" if t else "")
    print("  forme d'une note brève (dB) :", " ".join(f"{v:+.1f}" for v in np.median([h for d in data for h in d["shapes"]], axis=0)))


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("dossier", nargs="?", type=Path)
    a.add_argument("--rendus", type=Path)
    a.add_argument("--notes", type=Path)
    a = a.parse_args()
    if a.rendus:
        files = {a.rendus.name: sorted(a.rendus.glob("*.f32"))}
    else:
        every = [p for p in sorted(a.dossier.rglob("flute_*_phrase_mezzo-forte_*.mp3")) if "MACOSX" not in str(p)]
        files = {k: [p for p in every if re.search(f"_{k}$", p.stem)] for k in ("legato", "tenuto")}
    with ProcessPoolExecutor(4) as pool:
        for title, list_ in files.items():
            data = list(pool.map(study, list_))
            show(title, data)
            if a.notes and title == "legato":
                a.notes.write_text(json.dumps({d["nom"]: d["notes"] for d in data}))


if __name__ == "__main__":
    main()
