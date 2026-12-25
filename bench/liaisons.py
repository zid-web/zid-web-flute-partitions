#!/usr/bin/env python3
"""Examine une à une les 40 liaisons vibrées : quel défaut, et vient-il du raccord ou du vibrato ?

    python3 bench/liaisons.py rendus/C

Cinq mesures par liaison. Le seuil de chacune est le 95e centile de la même mesure au milieu de notes
vibrées tenues, sans liaison (« témoin ») : en deçà, l'écart ne se distingue pas du jeu du flûtiste.
  niveau      volume moyen sur un vibrato (0,2 s) avant et après, en plus de la même mesure à travers le témoin
  creux       creux bref (< 40 ms) au passage, plus rapide qu'un vibrato : rupture de continuité
  attaque     rebond bref (< 40 ms) du son au-dessus de 2,5 × la note : double attaque
  timbre      saut des harmoniques 2–5, moins celui des deux mêmes notes jouées séparément
  vibrato     décalage de phase du vibrato de part et d'autre (0,5 = opposition)
"""
import json
import sys

import numpy as np
from scipy.signal import butter, hilbert, sosfiltfilt

from measure import R, db, env, hz, load, name, rms, seg, tone


def notch(e, i, half=0.02, far=0.045, sign=1):
    """Creux (sign=1) ou bosse (−1) bref autour de l'indice i : écart à la droite entre −far et +far."""
    h, f = int(half / 0.002), int(far / 0.002)
    out = 0.0
    for c in range(i - h, i + h + 1):
        line = np.interp(c, [c - f, c + f], [np.median(e[c - f - 3 : c - f + 4]), np.median(e[c + f - 3 : c + f + 4])])
        out = max(out, sign * (line - e[c]))
    return out


def vib_phase(x, midi, at):
    """Phase (tours) du vibrato de hauteur, ramenée à l'instant 0, et sa profondeur (cents)."""
    f0 = hz(midi)
    c = int(rms(x[:, 1]) > rms(x[:, 0]))
    z = hilbert(sosfiltfilt(butter(2, [f0 * 0.85, f0 * 1.18], "bandpass", fs=R, output="sos"), x[:, c]))
    f = np.diff(np.unwrap(np.angle(z))) * R / 2 / np.pi
    f = f[: len(f) // 441 * 441].reshape(-1, 441).mean(1)
    cents = 1200 * np.log2(np.clip(f / f0, 0.9, 1.1))
    t = np.arange(len(cents)) * 0.01 + 0.005 + at
    best = (0, 0, 0)
    for rate in np.arange(3.8, 6.1, 0.1):
        m = np.stack([np.cos(2 * np.pi * rate * t), np.sin(2 * np.pi * rate * t), np.ones_like(t), t], 1)
        k, *_ = np.linalg.lstsq(m, cents, rcond=None)
        fit = 1 - ((cents - m @ k) ** 2).sum() / ((cents - cents.mean()) ** 2).sum()
        if fit > best[0]:
            best = (fit, np.arctan2(-k[1], k[0]) / 2 / np.pi, float(np.hypot(k[0], k[1])))
    return best


def junction(x, a, b, at):
    e = db(env(seg(x, at - 0.4, at + 0.4)))
    i = int((0.4 - 0.005) / 0.002)
    high = sosfiltfilt(butter(4, min(15000, 2.5 * hz(max(a, b))), "highpass", fs=R, output="sos"), seg(x, at - 0.4, at + 0.4), axis=0)
    eh = db(env(high))
    pre, post = seg(x, at - 0.225, at - 0.025), seg(x, at + 0.025, at + 0.225)
    va, vb = vib_phase(seg(x, at - 0.42, at - 0.03), a, -0.42), vib_phase(seg(x, at + 0.03, at + 0.42), b, 0.03)
    ha, hb = (np.maximum(-40, tone(s, m)["harm"][:4]) for s, m in ((seg(x, at - 0.42, at - 0.03), a), (seg(x, at + 0.03, at + 0.42), b)))
    d = abs((va[1] - vb[1] + 0.5) % 1 - 0.5)
    return {"niveau": abs(db(rms(post)) - db(rms(pre))), "creux": notch(e, i), "attaque": notch(eh, i, sign=-1),
            "timbre": np.array(hb) - np.array(ha), "vibrato": d, "profondeur": [va[2], vb[2]], "net": min(va[0], vb[0])}


def main(folder):
    x, notes, lead = load(folder, "tenues")
    control = [junction(x, n["midi"], n["midi"], lead + n["start"] + t) for n in notes if n["velocity"] > 0.5 for t in np.arange(0.9, 3.4, 0.21)]
    x, notes, lead = load(folder, "liaisons-vibrees")
    takes = json.load(open(f"{folder}/liaisons-vibrees.json"))["takes"]
    pairs = list(zip(notes[::2], notes[1::2]))
    got = [junction(x, a["midi"], b["midi"], lead + b["start"]) for a, b in pairs]
    # deux hauteurs n'ont pas le même timbre : on retire l'écart des mêmes notes jouées séparément
    y, alone, lead2 = load(folder, "chromatique")
    own = {n["midi"]: np.maximum(-40, tone(seg(y, lead2 + n["start"] + 0.25, lead2 + n["start"] + 1), n["midi"])["harm"][:4]) for n in alone}
    for g, (a, b) in zip(got, pairs):
        g["timbre"] = float(np.mean(np.abs(g["timbre"] - (own[b["midi"]] - own[a["midi"]]))))
    for g in control:
        g["timbre"] = float(np.mean(np.abs(g["timbre"])))
    keys = ("niveau", "creux", "attaque", "timbre", "vibrato")
    limit = {k: float(np.percentile([g[k] for g in control if k != "vibrato" or g["net"] > 0.5], 95)) for k in keys}
    print("seuils (témoin sans liaison) :", {k: round(v, 2) for k, v in limit.items()})
    count = dict.fromkeys(keys, 0)
    for i, ((a, b), g) in enumerate(zip(pairs, got)):
        bad = [k for k in keys if g[k] > limit[k] and (k != "vibrato" or g["net"] > 0.5)]
        for k in bad:
            count[k] += 1
        src = [q["source"].split(" ")[1] for q in takes[2 * i : 2 * i + 2]]
        g["defauts"] = bad
        print(f"{name(a['midi']):>4} → {name(b['midi']):4} {'/'.join(src):9}", *(f"{k} {g[k]:5.2f}" for k in keys), "|", ", ".join(bad) or "rien de plus que le vibrato")
    print("liaisons au-delà du témoin :", count, "— sans aucun défaut :", sum(not g["defauts"] for g in got), "/ 40 (5 % attendus par hasard et par mesure)")
    print("médianes", {k: (round(float(np.median([g[k] for g in got])), 2), "témoin", round(float(np.median([g[k] for g in control])), 2)) for k in keys})


if __name__ == "__main__":
    main(sys.argv[1])
