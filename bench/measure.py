#!/usr/bin/env python3
"""Mesure les rendus de bench/render.mjs : le signal produit par le moteur, pas les fichiers sources.

    python3 bench/measure.py rendus/A rendus/B rendus/C      # tableau comparatif + mesures.json

Niveau : valeur efficace des deux voies réunies. Spectre : somme des puissances des deux voies (les
additionner en mono annulerait des harmoniques). Chaque fonction décrit sa méthode.
"""
from __future__ import annotations

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.signal import butter, hilbert, sosfiltfilt

R = 44100
db = lambda v: 20 * np.log10(np.maximum(v, 1e-9))
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
name = lambda m: ["Do", "Do♯", "Ré", "Mi♭", "Mi", "Fa", "Fa♯", "Sol", "Sol♯", "La", "Si♭", "Si"][m % 12] + str(m // 12 - 1)


def load(folder: str, part: str):
    x = np.fromfile(f"{folder}/{part}.f32", np.float32).reshape(-1, 2).astype(np.float64)
    meta = json.loads(Path(f"{folder}/{part}.json").read_text())
    # une note muette passerait pour parfaite (ni creux, ni bosse, ni clic)
    silent = [n for n in meta["notes"] if db(rms(seg(x, meta["lead"] + n["start"], meta["lead"] + n["start"] + n["duration"]))) < -60]
    if silent:
        sys.exit(f"{folder}/{part} : {len(silent)} notes muettes, mesure impossible")
    return x, meta["notes"], meta["lead"]


def seg(x, a, b):
    return x[max(0, int(a * R)) : int(b * R)]


def rms(x):
    return float(np.sqrt((x**2).mean())) if len(x) else 0.0


def env(x, win=0.01, hop=0.002):
    p = np.concatenate([[0], np.cumsum((x**2).mean(1))])
    w = int(win * R)
    # instants exacts : un pas arrondi à l'échantillon dériverait de dizaines de ms sur un long rendu
    i = (np.arange(int((len(x) - w) / R / hop)) * hop * R).astype(int)
    return np.sqrt((p[i + w] - p[i]) / w)  # e[k] : centré sur k*hop + win/2


def spectrum(x):
    n = 1 << max(15, int(np.ceil(np.log2(len(x)))) + 1)
    return np.sqrt((np.abs(np.fft.rfft(x * np.hanning(len(x))[:, None], n, axis=0)) ** 2).sum(1)), n


def tone(x, midi):
    """Justesse (cents), harmoniques 2–6 (dB sous la fondamentale), centre spectral / fondamentale, souffle (dB)."""
    s, n = spectrum(x)
    f0, k = hz(midi), n / R
    off = weight = 0.0
    peaks = []
    for h in range(1, 7):
        if f0 * h > 18000:
            break
        lo, hi = (int(f0 * h * 2 ** (c / 1200) * k) for c in (-70, 70))
        i = lo + int(np.argmax(s[lo:hi]))
        a, b, c = np.log(s[i - 1 : i + 2] + 1e-12)
        f = (i + 0.5 * (a - c) / (a - 2 * b + c)) / k
        peaks.append(np.sqrt((s[lo:hi] ** 2).sum()))
        if h <= 3:
            off += 1200 * np.log2(f / (f0 * h)) * s[i]
            weight += s[i]
    f = np.arange(len(s)) / k
    band = (f > 150) & (f < 12000)
    harm = np.abs(f / f0 - np.round(f / f0)) * f0 < np.maximum(25, 0.05 * f0)
    harm &= np.round(f / f0) >= 1
    tonal, noise = (s[band & harm] ** 2).sum(), (s[band & ~harm] ** 2).sum()
    centroid = (f[band] * s[band] ** 2).sum() / (s[band] ** 2).sum()
    return {"cents": off / weight, "harm": [float(db(p / peaks[0])) for p in peaks[1:]], "centroid": centroid / f0,
            "breath": float(10 * np.log10(noise / tonal))}


def pitch(x, midi):
    """Justesse (cents) : fréquence instantanée moyenne, pondérée par l'amplitude, sur un nombre entier
    de vibratos. (Le pic du spectre d'une note vibrée tombe sur un extrême du vibrato, pas au centre.)"""
    f0 = hz(midi)
    c = int((x[:, 1] ** 2).sum() > (x[:, 0] ** 2).sum())
    z = hilbert(sosfiltfilt(butter(2, [f0 * 0.8, f0 * 1.25], "bandpass", fs=R, output="sos"), x[:, c]))
    f = np.diff(np.unwrap(np.angle(z))) * R / 2 / np.pi
    w = np.hanning(len(f)) * np.abs(z[1:])
    return float(1200 * np.log2((f * w).sum() / w.sum() / f0))


def clicks(x):
    """Impulsions large bande : énergie > 12 kHz sur 0,5 ms, comparée à la médiane locale (±15 ms).
    Un clic dépasse 8× et −74 dBFS. Le détecteur est vérifié en ajoutant un vrai clic (voir selftest)."""
    y = sosfiltfilt(butter(6, 12000, "highpass", fs=R, output="sos"), x, axis=0)
    w = 22
    e = np.sqrt((y[: len(y) // w * w] ** 2).reshape(-1, w * 2).mean(1))
    r = 30
    pad = np.pad(e, r, mode="reflect")
    med = np.median(np.lib.stride_tricks.sliding_window_view(pad, 2 * r + 1), axis=1)
    hit = np.flatnonzero((e > 8 * np.maximum(med, 1e-6)) & (e > 2e-4))
    return [float(t) for t in hit[np.insert(np.diff(hit) > 20, 0, True)] * w / R] if len(hit) else []


def selftest(x):
    """Part des clics ajoutés (saut de 0,05 au milieu d'une note) retrouvés par le détecteur."""
    y = x.copy()
    at = np.linspace(0.6, len(x) / R - 1, 12)
    for t in at:
        i = int(t * R)
        y[i : i + 200] += 0.05 * np.linspace(1, 0, 200)[:, None]
    found = clicks(y)
    return sum(any(abs(f - t) < 0.01 for f in found) for t in at) / len(at)


def comparable(x, notes, lead):
    out = []
    for n in notes:
        s = seg(x, lead + n["start"] + 0.25, lead + n["start"] + n["duration"] * 0.9 - 0.08)
        out.append({"midi": n["midi"], "level": db(rms(s)), "balance": db(rms(s[:, 0])) - db(rms(s[:, 1])), **tone(s, n["midi"]), "cents": pitch(s, n["midi"])})
    return out


def successive(v):
    """Écarts entre demi-tons voisins, même nuance. Centre spectral rapporté à la fondamentale."""
    return {
        "niveau": [abs(b["level"] - a["level"]) for a, b in zip(v, v[1:])],
        "centre": [100 * abs(b["centroid"] / a["centroid"] - 1) for a, b in zip(v, v[1:])],
        "timbre": [float(np.mean(np.abs(np.maximum(-45, a["harm"][:4]) - np.maximum(-45, b["harm"][:4])))) if min(len(a["harm"]), len(b["harm"])) >= 4 else 0 for a, b in zip(v, v[1:])],
        "position": [abs(b["balance"] - a["balance"]) for a, b in zip(v, v[1:])],
    }


def slur(x, at):
    """Écart à l'enveloppe attendue (droite en dB entre les deux notes établies), ±70 ms autour du passage."""
    x, at = seg(x, at - 0.3, at + 0.35), 0.3
    e = db(env(x))
    k = lambda t: int(round((t - 0.005) / 0.002))
    before, after = (np.median(e[k(at + a) : k(at + b)]) for a, b in ((-0.2, -0.07), (0.09, 0.24)))
    t = np.arange(k(at - 0.07), k(at + 0.07))
    d = e[t] - np.interp(t, [t[0], t[-1]], [before, after])
    return float(d.min()), float(d.max())


def crossing(x, a, b, at):
    """Durée où les deux hauteurs s'entendent ensemble : part de la nouvelle note entre 10 et 90 % (fenêtres 25 ms)."""
    w = int(0.025 * R)
    ts = np.arange(-0.09, 0.09, 0.003)
    win = np.hanning(w)
    basis = [np.exp(-2j * np.pi * hz(m) * np.arange(w) / R) * win for m in (a, b)]
    part = []
    for t in ts:
        s = seg(x, at + t - 0.0125, at + t + 0.0135)[:w]
        p = [sum(abs((s[:, c] * z).sum()) ** 2 for c in (0, 1)) for z in basis]
        part.append(p[1] / (p[0] + p[1] + 1e-12))
    part = np.array(part)
    up = np.flatnonzero(part > 0.9)
    low = np.flatnonzero(part < 0.1)
    return float((up[up > low[-1]][0] - low[-1]) * 3) if len(low) and len(up[up > low[-1]]) else float("nan")


def onset(x, at, before=0.12, after=0.25):
    """Instant (ms, par rapport à la partition) où le niveau atteint la moitié de son maximum."""
    e = env(x, 0.006, 0.001)
    k = lambda t: int(round((t - 0.003) / 0.001))
    s = e[max(0, k(at - before)) : k(at + after)]
    return float((np.argmax(s > s.max() * 0.5) + max(0, k(at - before))) * 0.001 + 0.003 - at) * 1000


def vibrato(x, midi):
    """Fréquence (Hz), profondeur (± cents) et régularité (0–1) : modulation de la fondamentale."""
    f0 = hz(midi)
    c = int(np.argmax([rms(x[:, 0]), rms(x[:, 1])]))
    y = sosfiltfilt(butter(2, [f0 * 0.8, f0 * 1.25], "bandpass", fs=R, output="sos"), x[:, c])
    f = np.diff(np.unwrap(np.angle(hilbert(y)))) * R / 2 / np.pi
    f = f[: len(f) // 441 * 441].reshape(-1, 441).mean(1)
    cents = 1200 * np.log2(np.clip(f / np.median(f), 0.8, 1.25))
    cents = cents[5:-5] - np.convolve(cents, np.ones(50) / 50, "same")[5:-5]
    s = np.abs(np.fft.rfft(cents * np.hanning(len(cents)), 4096))
    q = np.fft.rfftfreq(4096, 0.01)
    b = (q > 3) & (q < 8)
    i = int(np.argmax(np.where(b, s, 0)))
    reg = float((s[max(0, i - 25) : i + 26] ** 2).sum() / (s[(q > 1)] ** 2).sum())
    return {"hz": float(q[i]), "cents": float(np.sqrt(2) * np.std(cents)), "reg": reg}


def measure(folder: str) -> dict:
    out: dict = {}
    parts = {p.stem for p in Path(folder).glob("*.f32")}
    x, notes, lead = load(folder, "chromatique")
    v = comparable(x, notes, lead)
    out["chromatique"] = {**successive(v), "cents": [abs(n["cents"]) for n in v], "notes": v,
                          "souffle": [n["breath"] for n in v]}
    x, notes, lead = load(folder, "nuances")
    v = comparable(x, notes, lead)
    rows = [v[i : i + 4] for i in range(0, len(v), 4)]
    out["nuances"] = {
        "p-mp": [r[1]["level"] - r[0]["level"] for r in rows], "mp-mf": [r[2]["level"] - r[1]["level"] for r in rows],
        "mf-f": [r[3]["level"] - r[2]["level"] for r in rows], "p-f": [r[3]["level"] - r[0]["level"] for r in rows],
        "brillance f/p": [100 * (r[3]["centroid"] / r[0]["centroid"] - 1) for r in rows],
        "brillance ordonnee": [sum(b["centroid"] >= a["centroid"] * 0.98 for a, b in zip(r, r[1:])) for r in rows], "notes": v}
    x, notes, lead = load(folder, "detachees")
    ends, over = [], []
    e = env(x, 0.006, 0.001)
    for n, m in zip(notes, notes[1:]):
        a = lead + n["start"]
        s = e[int(max(0, a - 0.08) * 1000) : int((a + 0.6) * 1000)]
        loud = np.flatnonzero(s > s.max() * 0.5)
        ends.append(float(loud[-1] - loud[0] - 1000 * n["duration"] * n["gate"]))
        over.append(db(rms(seg(x, a + n["duration"] - 0.03, a + n["duration"] - 0.01))) - db(s.max()))
    out["detachees"] = {"depart ms": [onset(x, lead + n["start"]) for n in notes], "duree ms": ends, "reste dB": over, "clics": clicks(x)}
    for part in ("liaisons", "liaisons-vibrees"):
        x, notes, lead = load(folder, part)
        j = [(a, b, lead + b["start"]) for a, b in zip(notes[::2], notes[1::2])]
        d = [slur(x, t) for *_, t in j]
        out[part] = {"creux dB": [-q[0] for q in d], "pic dB": [q[1] for q in d],
                     "passage ms": [crossing(x, a["midi"], b["midi"], t) for a, b, t in j], "clics": clicks(x)}
    x, notes, lead = load(folder, "tenues")
    vib, fall = [], []
    for n in notes:
        a = lead + n["start"]
        vib.append({"midi": n["midi"], "v": n["velocity"], **vibrato(seg(x, a + 0.4, a + 3.4), n["midi"])})
        e2 = db(env(seg(x, a + 3.4, a + 5)))
        q = np.flatnonzero(e2 > e2[:50].mean() - 6)[-1]
        quiet = e2[q:] < e2[:50].mean() - 26
        fall.append(float(np.argmax(quiet) * 2) if quiet.any() else float("nan"))
    # témoin : la même mesure au milieu de notes tenues, sans aucune liaison
    for key, soft in (("temoin droit", True), ("temoin vibre", False)):
        d = [slur(x, lead + n["start"] + t) for n in notes if (n["velocity"] < 0.5) == soft for t in np.arange(0.8, 3.2, 0.17)]
        out[key] = {"creux dB": [-q[0] for q in d], "pic dB": [q[1] for q in d]}
    out["tenues"] = {"vibrato": vib, "extinction ms": fall, "clics": clicks(x)}
    peaks, over1, clk = [], 0, 0
    for p in sorted(parts):
        y = load(folder, p)[0]
        peaks.append(float(np.abs(y).max()))
        over1 += int((np.abs(y) >= 1).sum())
        clk += len(clicks(y))
    out["signal"] = {"crete": max(peaks), "satures": over1, "clics": clk, "detecteur": selftest(load(folder, "tenues")[0]), "rendus": len(parts)}
    return out


# (libellé, extraction, cible, sens) : la valeur jugée est la plus défavorable ; la médiane est donnée à côté.
def lines():
    g = lambda a, b: lambda r: r[a][b]
    return [
        ("Signal : crête", lambda r: [r["signal"]["crete"]], 1, "<"),
        ("Signal : échantillons ≥ 1", lambda r: [r["signal"]["satures"]], 0, "≤"),
        ("Signal : clics détectés", lambda r: [r["signal"]["clics"]], 0, "≤"),
        ("Timbre : niveau entre demi-tons (dB)", g("chromatique", "niveau"), 1.5, "≤"),
        ("Timbre : centre spectral (%)", g("chromatique", "centre"), 15, "≤"),
        ("Timbre : harmoniques 2–5 (dB)", g("chromatique", "timbre"), None, ""),
        ("Timbre : déplacement gauche/droite (dB)", g("chromatique", "position"), None, ""),
        ("Nuances : p → mp (dB)", g("nuances", "p-mp"), 2, "≥"),
        ("Nuances : mp → mf (dB)", g("nuances", "mp-mf"), 2, "≥"),
        ("Nuances : mf → f (dB)", g("nuances", "mf-f"), 2, "≥"),
        ("Nuances : p → f (dB)", g("nuances", "p-f"), 8, "≥"),
        ("Nuances : brillance f / p (%)", g("nuances", "brillance f/p"), 0, "≥"),
        ("Transposition : justesse (cents)", g("chromatique", "cents"), 5, "≤"),
        ("Détaché : écart de départ (ms)", lambda r: [abs(v) for v in r["detachees"]["depart ms"]], 20, "≤"),
        ("Détaché : écart de durée (ms)", lambda r: [abs(v) for v in r["detachees"]["duree ms"]], 20, "≤"),
        ("Détaché : reste avant la note suivante (dB)", g("detachees", "reste dB"), -20, "≤"),
        ("Legato, son droit : creux (dB)", g("liaisons", "creux dB"), 3, "≤"),
        ("Legato, son droit : pic (dB)", g("liaisons", "pic dB"), 2, "≤"),
        ("  témoin sans liaison : creux (dB)", g("temoin droit", "creux dB"), 3, "≤"),
        ("  témoin sans liaison : pic (dB)", g("temoin droit", "pic dB"), 2, "≤"),
        ("Legato, son vibré : creux (dB)", g("liaisons-vibrees", "creux dB"), 3, "≤"),
        ("Legato, son vibré : pic (dB)", g("liaisons-vibrees", "pic dB"), 2, "≤"),
        ("  témoin vibré sans liaison : creux (dB)", g("temoin vibre", "creux dB"), 3, "≤"),
        ("  témoin vibré sans liaison : pic (dB)", g("temoin vibre", "pic dB"), 2, "≤"),
        ("Legato : passage (ms)", g("liaisons", "passage ms"), None, ""),
        ("Tenues : extinction (ms)", g("tenues", "extinction ms"), None, ""),
    ]


def main() -> None:
    folders = sys.argv[1:]
    with ProcessPoolExecutor() as pool:
        res = dict(zip(folders, pool.map(measure, folders)))
    print("médiane / pire cas (conformes)".rjust(60))
    print("indicateur".ljust(46), "cible".rjust(7), *(Path(f).name.rjust(26) for f in folders))
    for label, get, target, way in lines():
        cells = []
        for f in folders:
            v = np.array(get(res[f]), float)
            v = v[np.isfinite(v)]
            ok = np.ones(len(v), bool) if target is None else {"<": v < target, "≤": v <= target, "≥": v >= target}[way]
            worst = v.min() if way == "≥" else v.max()
            cells.append(f"{np.median(v):.1f} / {worst:.1f}" + ("" if target is None else f" ({ok.sum()}/{len(v)})"))
        print(label.ljust(46), (f"{way} {target}" if target is not None else "").rjust(7), *(c.rjust(26) for c in cells))
    for f in folders:
        vb = res[f]["tenues"]["vibrato"]
        print(Path(f).name, "vibrato :", " ".join(f"{name(v['midi'])}@{v['v']}:{v['hz']:.1f}Hz±{v['cents']:.0f}c" for v in vb))
        print(Path(f).name, "détecteur de clics : retrouve", f"{100 * res[f]['signal']['detecteur']:.0f} % des clics ajoutés")
        Path(f, "mesures.json").write_text(json.dumps(res[f], default=float))


if __name__ == "__main__":
    main()
