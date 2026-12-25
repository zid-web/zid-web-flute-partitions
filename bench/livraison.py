#!/usr/bin/env python3
"""Extraits à écouter et test à l'aveugle, à partir des rendus de `render.mjs phrases`.

  python3 bench/livraison.py rendus/A rendus/B rendus/C sortie/

Écrit les WAV (24 bits, même volume perçu : filtre K de la norme UIT-R BS.1770), un spectrogramme par
phrase, les mesures par phrase et `ecoute-a-l-aveugle.html` (autonome : sons intégrés, rien n'est envoyé).
"""
import base64
import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from scipy.io import wavfile
from scipy.signal import lfilter, spectrogram

import measure as M

TITLES = {"A": "A · ancien moteur", "B": "B · 0.8.0", "C": "C · 0.9.0"}
LOUDNESS = -24.0


def loudness(x: np.ndarray) -> float:
    """Volume perçu (LUFS), silences écartés."""
    y = lfilter([1.5308412300, -2.6509799951, 1.1690790799], [1, -1.6636551132, 0.7125954280], x, axis=0)
    y = lfilter([1, -2, 1], [1, -1.9891696736, 0.9891990357], y, axis=0)
    w = int(0.4 * M.R)
    p = np.array([(y[i : i + w] ** 2).mean(0).sum() for i in range(0, len(y) - w, w // 4)])
    p = p[p > 1e-7]
    p = p[p > p.mean() * 0.1]
    return float(-0.691 + 10 * np.log10(p.mean()))


def flux(x: np.ndarray) -> np.ndarray:
    """Changement de timbre d'une image de 23 ms à l'autre, volume neutralisé (0 = identique, 1 = tout autre)."""
    f, t, s = spectrogram(x[:, 0], M.R, nperseg=2048, noverlap=1024, mode="magnitude")
    loud = s.sum(0) > s.sum(0).max() * 0.03
    s = s / np.maximum(np.linalg.norm(s, axis=0), 1e-12)
    d = np.linalg.norm(np.diff(s, axis=1), axis=0) / np.sqrt(2)
    return d[loud[1:] & loud[:-1]]


def one(job):
    name, folders, out = job
    fig, axes = plt.subplots(3, 1, figsize=(13, 8), sharex=True, constrained_layout=True)
    rows, sounds = {}, {}
    for ax, (key, folder) in zip(axes, folders.items()):
        x, notes, _ = M.load(folder, name)
        y = x * 10 ** ((LOUDNESS - loudness(x)) / 20)
        assert np.abs(y).max() < 1, name
        wav = out / "wav" / f"{name}_{key}.wav"
        wavfile.write(wav, M.R, (np.clip(y, -1, 1) * (2**31 - 1)).astype(np.int32) & ~255)
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-c:a", "pcm_s24le", wav.with_suffix(".tmp.wav")], check=True)
        wav.with_suffix(".tmp.wav").replace(wav)
        mp3 = subprocess.run(["ffmpeg", "-v", "error", "-i", wav, "-c:a", "libmp3lame", "-b:a", "128k", "-f", "mp3", "-"], check=True, capture_output=True).stdout
        sounds[key] = base64.b64encode(mp3).decode()
        fl = flux(x)
        rows[key] = {"crete": float(np.abs(x).max()), "clics": len(M.clicks(x)), "flux median": float(np.median(fl)), "flux 95 %": float(np.percentile(fl, 95)), "volume LUFS": loudness(x)}
        f, t, s = spectrogram(y.mean(1) if False else y[:, 0], M.R, nperseg=2048, noverlap=1024)
        keep = f < 9000
        ax.pcolormesh(t, f[keep] / 1000, 10 * np.log10(s[keep] + 1e-12), vmin=-95, vmax=-35, cmap="magma", rasterized=True)
        ax.set_title(f"{TITLES[key]} — {rows[key]['clics']} clic(s), flux spectral {rows[key]['flux median']:.3f}", loc="left", fontsize=10)
        ax.set_ylabel("kHz")
    axes[-1].set_xlabel("secondes")
    fig.suptitle(f"{name} — voie gauche, même volume perçu", fontsize=12)
    fig.savefig(out / "spectrogrammes" / f"{name}.png", dpi=100)
    plt.close(fig)
    return name, rows, sounds


def main() -> None:
    *folders, out = sys.argv[1:]
    out = Path(out)
    for d in ("wav", "spectrogrammes"):
        (out / d).mkdir(parents=True, exist_ok=True)
    names = sorted(p.stem for p in Path(folders[0]).glob("[0-9]*.f32"))
    by = dict(zip("ABC", folders))
    with ProcessPoolExecutor(3) as pool:
        res = list(pool.map(one, [(n, by, out) for n in names]))
    rows = {n: r for n, r, _ in res}
    (out / "mesures-phrases.json").write_text(json.dumps(rows, indent=1))
    print("phrase".ljust(28), *(f"{k} clics  crête  flux méd/95 %".rjust(34) for k in "ABC"))
    for n, r in rows.items():
        print(n.ljust(28), *(f"{r[k]['clics']:3d}   {r[k]['crete']:.2f}   {r[k]['flux median']:.3f} / {r[k]['flux 95 %']:.3f}".rjust(34) for k in "ABC"))
    page = Path(__file__).with_name("ecoute.html").read_text()
    (out / "ecoute-a-l-aveugle.html").write_text(page.replace("/*SONS*/{}", json.dumps({n: s for n, _, s in res})))


if __name__ == "__main__":
    main()
