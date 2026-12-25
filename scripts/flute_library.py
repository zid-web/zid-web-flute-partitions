#!/usr/bin/env python3
"""Banque multi-échantillonnée de flûte traversière (public/samples/flute-vsco/).

Source : VSCO-2 Community Edition (Versilian Studios), dossier Woodwinds/Flute, licence CC0 1.0 —
https://github.com/sgossner/VSCO-2-CE

    python3 scripts/flute_library.py <dossier VSCO-2-CE>

Toutes les prises des quatre jeux sont gardées, chacune étant un véritable enregistrement :
  susNV  tenue sans vibrato (douce v1, forte v2/v3)     susvib  tenue avec vibrato (une nuance)
  stac   détachée (v1 à v4, deux prises chacune)        expvib  tenue enflée (écoute de comparaison)

Traitement volontairement minimal, pour garder le timbre : silence de départ retiré, grondement de la
salle coupé sous la fondamentale (filtre à phase nulle), volume égalisé (la nuance écrite fixe le
volume dans l'application), fin en fondu. Stéréo d'origine, FLAC 16 bits (sans perte ni silence
ajouté par un codec). Rien n'est transposé ni synthétisé. Nécessite ffmpeg, numpy et scipy.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfiltfilt

OUT = Path("public/samples/flute-vsco")
RATE = 44100
TARGET_RMS = 0.12
PREROLL = 0.01
MAX_SECONDS = {"susNV": 6.0, "susvib": 6.0, "expvib": 6.0, "stac": 1.0}
STEP = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
# Les fichiers VSCO nomment le do central « C3 » : octave du nom + 1 = octave scientifique.
NAME = re.compile(r"LDFlute_(susNV|susvib|expvib|stac)_([A-G])(#?)(\d)_v(\d)_(?:rr)?(\d)\.wav$")


def decode(path: Path) -> np.ndarray:
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "2", "-ar", str(RATE), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).astype(np.float64)


def envelope(x: np.ndarray, win: float = 0.01) -> np.ndarray:
    """Niveau (les deux voies) par fenêtres successives."""
    w = int(win * RATE)
    n = len(x) // w
    return np.sqrt((x[: n * w] ** 2).reshape(n, w * 2).mean(1))


def cents_off(x: np.ndarray, f0: float) -> float:
    """Écart de justesse (cents) : pic de la fondamentale et de ses harmoniques, pondérés."""
    n = 1 << 18
    win = np.hanning(len(x))[:, None]
    spec = np.abs(np.fft.rfft(x * win, n, axis=0)).sum(1)
    out, weight = 0.0, 0.0
    for h in (1, 2, 3):
        lo, hi = (int(f0 * h * 2 ** (c / 1200) * n / RATE) for c in (-60, 60))
        k = lo + int(np.argmax(spec[lo:hi]))
        a, b, c = np.log(spec[k - 1 : k + 2] + 1e-12)
        f = (k + 0.5 * (a - c) / (a - 2 * b + c)) * RATE / n
        out += 1200 * np.log2(f / (f0 * h)) * spec[k]
        weight += spec[k]
    return out / weight


def prepare(path: Path) -> dict:
    kind, step, sharp, octave, velocity, take = NAME.search(path.name).groups()
    midi = (int(octave) + 2) * 12 + STEP[step] + (1 if sharp else 0)
    f0 = 440 * 2 ** ((midi - 69) / 12)
    x = sosfiltfilt(butter(4, 0.6 * f0, "highpass", fs=RATE, output="sos"), decode(path), axis=0)
    env = envelope(x)
    top = np.percentile(env[: int(4 / 0.01)], 95) if kind != "stac" else env.max()
    onset = int(np.argmax(env > top * 0.05)) * 0.01
    x = x[max(0, int((onset - PREROLL) * RATE)) :][: int(MAX_SECONDS[kind] * RATE)]
    env = envelope(x)
    # partie qui sert à mesurer niveau et justesse
    if kind == "stac":
        loud = np.flatnonzero(env > env.max() * 0.5)
        a, b = loud[0] * 0.01, (loud[-1] + 1) * 0.01
        # la note finit d'elle-même : on garde jusqu'à l'extinction dans la salle
        alive = np.flatnonzero(env > env.max() * 0.01)[-1] * 0.01
        x = x[: int((alive + 0.05) * RATE)]
    else:
        a, b = 0.5, min(3.5, len(x) / RATE - 0.3)
    body = x[int(a * RATE) : int(b * RATE)]
    rms = float(np.sqrt((body ** 2).mean()))
    ready = float(np.argmax(env > rms * 0.5) * 0.01)
    # dernier instant où le son tient encore (au-delà : extinction), pour prolonger une très longue note
    held = min(float(np.flatnonzero(env > rms * 0.6)[-1]) * 0.01, len(x) / RATE - 0.35) if kind != "stac" else b
    gain = min(TARGET_RMS / rms, 0.95 / float(np.abs(x).max()))
    x = x * gain
    fade = int((0.05 if kind == "stac" else 0.3) * RATE)
    x[-fade:] *= np.linspace(1, 0, fade)[:, None]
    name = f"{kind}-{midi}-v{velocity}-{take}.flac"
    pcm = np.round(x * 32767 + np.random.default_rng(midi).uniform(-0.5, 0.5, x.shape)).clip(-32768, 32767).astype("<i2")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE), "-ac", "2", "-i", "-",
                    "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact",
                    "-compression_level", "12", str(OUT / name)], input=pcm.tobytes(), check=True)
    return {"file": name, "kind": kind, "midi": midi, "layer": int(velocity), "take": int(take),
            "seconds": round(len(x) / RATE, 3), "cents": round(cents_off(body, f0), 1), "ready": round(ready, 3),
            "end": round(held, 3), "sourceDb": round(20 * np.log10(rms), 1), "gainDb": round(20 * np.log10(gain), 1),
            "bytes": (OUT / name).stat().st_size}


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    files = sorted(p for p in (Path(sys.argv[1]) / "Woodwinds/Flute").glob("*/*.wav") if NAME.search(p.name))
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor() as pool:
        takes = sorted(pool.map(prepare, files), key=lambda t: (t["kind"], t["midi"], t["layer"], t["take"]))
    (OUT / "library.json").write_text(
        "[\n" + ",\n".join(json.dumps(t) for t in takes) + "\n]\n", encoding="utf-8")
    print(f"{len(takes)} prises, {sum(t['bytes'] for t in takes) / 1e6:.1f} Mo")
    for t in takes:
        print(" ".join(f"{k}={v}" for k, v in t.items() if k != "file"))


if __name__ == "__main__":
    main()
