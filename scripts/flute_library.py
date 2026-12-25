#!/usr/bin/env python3
"""Banque multi-échantillonnée de flûte traversière (public/samples/flute-vsco/).

Source : VSCO-2 Community Edition (Versilian Studios), dossier Woodwinds/Flute, licence CC0 1.0 —
https://github.com/sgossner/VSCO-2-CE

    python3 scripts/flute_library.py <dossier VSCO-2-CE>

Toutes les prises des quatre jeux sont gardées, chacune étant un véritable enregistrement :
  susNV  tenue sans vibrato (douce v1, forte v2/v3)     susvib  tenue avec vibrato (une nuance)
  stac   détachée (v1 à v4, deux prises chacune)        expvib  tenue enflée (écoute de comparaison)

Rien n'est synthétisé, transposé, ni doté d'un vibrato. Traitement, toujours fixe pour une prise :
  - silence de départ retiré, grondement de la salle coupé sous la fondamentale ;
  - salle corrigée : pour une même note, les deux micros diffèrent de 5 à 7 dB par harmonique et le
    son saute d'un côté à l'autre d'un demi-ton au suivant. Un modèle lisse du timbre de cette flûte
    (hauteur × force, ajusté sur toutes les prises) donne la valeur attendue de chaque harmonique ;
    chaque voie y est ramenée par un filtre fixe à phase minimale, ±12 dB au plus ;
  - dérive lente de justesse retirée (< 1 Hz : le vibrato du flûtiste reste entier) ;
  - tenues graves (jusqu'à Mi5) : le timbre change pendant les 5 s de la prise (jusqu'à 30 % sur La4) et
    sautait d'une note à l'autre ; cette lente dérive est retirée, harmonique par harmonique, ±8 dB au plus ;
  - lents changements de volume de la tenue retirés, volume égalisé (la nuance écrite fixe le volume dans l'application) ;
  - tenues : 5 s de son tenu, puis la vraie fin de la note (`tail`), avec sa résonance.
Stéréo d'origine, FLAC 16 bits. Nécessite ffmpeg, numpy et scipy.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from scipy.signal import butter, fftconvolve, hilbert, resample_poly, sosfiltfilt

OUT = Path("public/samples/flute-vsco")
RATE = 44100
TARGET_RMS = 0.12
PREROLL = 0.01
HELD = 5.0  # son tenu gardé (s)
TAIL_LEAD = 0.25  # la fin de note commence ce délai avant l'extinction
HARMONICS = 12
MAX_CORRECTION = 12.0
STEP = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
# Les fichiers VSCO nomment le do central « C3 » : octave du nom + 1 = octave scientifique.
NAME = re.compile(r"LDFlute_(susNV|susvib|expvib|stac)_([A-G])(#?)(\d)_v(\d)_(?:rr)?(\d)\.wav$")


# jusqu'à cette note (Mi5), le timbre des tenues évolue assez pour s'entendre d'une prise à l'autre
LOW = 76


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


def strength(kind: str, layers: list[int], layer: int) -> int:
    """Force jouée, sur l'échelle MIDI des nuances écrites (mêmes valeurs que fluteLibrary.ts)."""
    if kind in ("susvib", "expvib"):
        return 88
    rank, n = layers.index(layer), len(layers)
    if kind == "stac":
        return {2: [56, 104], 3: [56, 88, 104], 4: [45, 67, 88, 104]}[n][rank]
    return 56 if n > 1 and rank == 0 else 104


def straighten(x: np.ndarray, f0: float, a: float, b: float) -> np.ndarray:
    """Retire la dérive lente de justesse entre a et b (s) ; attaque et fin gardent leur mouvement."""
    c = int((x[:, 1] ** 2).sum() > (x[:, 0] ** 2).sum())
    y = sosfiltfilt(butter(2, [f0 * 0.85, f0 * 1.18], "bandpass", fs=RATE, output="sos"), x[:, c])
    w = 441
    amp = np.abs(hilbert(y))
    f = np.diff(np.unwrap(np.angle(hilbert(y))), append=0) * RATE / (2 * np.pi)
    n = len(f) // w
    f, amp = (f[: n * w].reshape(n, w).mean(1), amp[: n * w].reshape(n, w).mean(1))
    lo, hi = int(a * 100), min(n, int(b * 100))
    cents = np.clip(1200 * np.log2(np.maximum(f[lo:hi], 1) / f0), -60, 60)
    # moyenne glissante de Hann sur 1,2 s (plusieurs vibratos), bords prolongés
    k = np.hanning(121)
    pad = np.pad(cents * amp[lo:hi], 60, mode="reflect"), np.pad(amp[lo:hi], 60, mode="reflect")
    slow = np.convolve(pad[0], k, "valid") / np.convolve(pad[1], k, "valid")
    track = np.interp(np.arange(len(x)), np.arange(lo, hi) * w + w / 2, slow)
    pos = np.concatenate([[0], np.cumsum(2 ** (-track / 1200))[:-1]])
    pos = pos[pos < len(x) - 2]
    # lecture à vitesse très légèrement variable, sur le son suréchantillonné
    up = resample_poly(x, 4, 1, axis=0)
    return np.stack([np.interp(pos * 4, np.arange(len(up)), up[:, ch]) for ch in (0, 1)], axis=1)


def steady(x: np.ndarray, a: float, b: float) -> np.ndarray:
    """Retire les lents changements de volume de la tenue (> 1 s, ±4 dB) : dans un exercice de notes
    longues ils ne veulent rien dire pour la partition. Vibrato, attaque et fin restent intacts."""
    e = np.log(np.maximum(envelope(x), 1e-7))
    lo, hi = int(a * 100), int(b * 100)
    k = np.hanning(121) / np.hanning(121).sum()
    slow = np.convolve(np.pad(e[lo:hi], 60, mode="reflect"), k, "valid")
    gain = np.clip(np.median(slow) - slow, -0.46, 0.46)
    track = np.interp(np.arange(len(x)), np.arange(lo, hi) * 441 + 220, gain)
    return x * np.exp(track)[:, None]


def even_timbre(x: np.ndarray, f0: float, a: float, b: float) -> np.ndarray:
    """Retire la lente évolution du timbre d'une tenue (> 1 s, ±8 dB par harmonique) : le son des prises
    graves s'éclaircit pendant les 5 s, alors qu'une note courte n'en joue que le début. Filtres fixes
    fondus l'un dans l'autre toutes les 0,6 s : vibrato, souffle et attaque restent intacts."""
    centers = np.arange(a + 0.6, max(a + 0.7, b - 0.5), 0.6)
    pieces = [harmonics(x[int((c - 0.6) * RATE) : int((c + 0.6) * RATE)], f0) for c in centers]
    whole = harmonics(x[int(a * RATE) : int(b * RATE)], f0)
    t = np.arange(len(x)) / RATE
    y = np.zeros_like(x)
    for i, c in enumerate(centers):
        w = np.interp(t, centers, np.eye(len(centers))[i])
        for ch in (0, 1):
            n = int(np.isfinite(whole[:, ch]).sum())
            gains = np.clip(whole[:n, ch] - pieces[i][:n, ch], -8, 8)
            y[:, ch] += w * fftconvolve(x[:, ch], room_filter(gains, f0))[: len(x)]
    return y


def harmonics(x: np.ndarray, f0: float) -> np.ndarray:
    """Part de chaque harmonique dans l'énergie de chaque voie (dB), n × 2 ; nan au-delà de 16 kHz."""
    n = 1 << 18
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x))[:, None], n, axis=0)) ** 2
    out = np.full((HARMONICS, 2), np.nan)
    for h in range(1, HARMONICS + 1):
        if f0 * h < 16000:
            lo, hi = (int(f0 * h * 2 ** (c / 1200) * n / RATE) for c in (-60, 60))
            out[h - 1] = spec[lo:hi].sum(0)
    return 10 * np.log10(out / np.nansum(out, 0) + 1e-9)


def analyse(job: tuple[Path, list[int]]) -> dict:
    path, layers = job
    kind, step, sharp, octave, velocity, take = NAME.search(path.name).groups()
    midi = (int(octave) + 2) * 12 + STEP[step] + (1 if sharp else 0)
    f0 = 440 * 2 ** ((midi - 69) / 12)
    x = sosfiltfilt(butter(4, 0.6 * f0, "highpass", fs=RATE, output="sos"), decode(path), axis=0)
    env = envelope(x)
    noise = float(np.percentile(env, 1))
    top = np.percentile(env[: int(4 / 0.01)], 95) if kind != "stac" else env.max()
    onset = int(np.argmax(env > top * 0.05)) * 0.01
    x = x[max(0, int((onset - PREROLL) * RATE)) :]
    env = envelope(x)
    if kind == "stac":
        loud = np.flatnonzero(env > env.max() * 0.5)
        a, b = loud[0] * 0.01 + 0.02, (loud[-1] + 1) * 0.01
    else:
        a, b = 0.5, min(3.5, len(x) / RATE - 0.3)
        end = float(np.flatnonzero(env > np.median(env) * 0.6)[-1]) * 0.01
        x = steady(straighten(x, f0, 0.3, end - 0.05), 0.35, end - 0.1)
        # le modèle de timbre se calcule sur l'enregistrement tel quel
        plain = harmonics(x[int(a * RATE) : int(b * RATE)], f0)
        if midi <= LOW:
            x = steady(even_timbre(x, f0, 0.25, end - 0.1), 0.35, end - 0.1)
    body = x[int(a * RATE) : int(b * RATE)]
    level = float(np.sqrt((body ** 2).mean()))
    return {"kind": kind, "midi": midi, "layer": int(velocity), "take": int(take), "f0": f0, "x": x, "a": a, "b": b,
            "strength": strength(kind, layers, int(velocity)), "harm": harmonics(body, f0) if kind == "stac" else plain,
            "snr": round(20 * np.log10(level / max(noise, 1e-9)), 1), "sourceDb": round(20 * np.log10(level), 1)}


def basis(midi, force) -> np.ndarray:
    k, v = (np.asarray(midi) - 78) / 18, (np.asarray(force) - 80) / 24
    return np.stack([np.ones_like(k), k, k**2, v, v * k], axis=-1)


def timbre_model(takes: list[dict]) -> np.ndarray:
    """Timbre de la flûte : niveau de chaque harmonique selon la hauteur et la force (moindres carrés
    robustes, moyenne des deux micros). C'est aussi ce qui dit combien « forte » brille de plus."""
    m = basis([t["midi"] for t in takes], [t["strength"] for t in takes])
    out = []
    for h in range(HARMONICS):
        y = np.array([10 * np.log10((10 ** (t["harm"][h] / 10)).mean()) for t in takes])
        ok = np.isfinite(y)
        w = np.ones(ok.sum())
        for _ in range(30):
            c = np.linalg.lstsq(m[ok] * w[:, None], y[ok] * w, rcond=None)[0]
            w = np.sqrt(1 / np.maximum(1, np.abs(y[ok] - m[ok] @ c) / 3))
        out.append(c)
    return np.array(out)


def room_filter(gains: np.ndarray, f0: float) -> np.ndarray:
    """Filtre à phase minimale (pas de pré-écho sur l'attaque) passant par un gain par harmonique."""
    n = 16384
    f = np.fft.rfftfreq(n, 1 / RATE)
    centers = f0 * np.arange(1, len(gains) + 1)
    db = np.interp(np.log(np.maximum(f, 1)), np.log(centers), gains)
    db *= np.clip((20000 - f) / 6000, 0, 1)
    spec = np.fft.irfft(db * np.log(10) / 20, n)  # cepstre, replié pour une phase minimale
    spec[1 : n // 2] *= 2
    spec[n // 2 + 1 :] = 0
    h = np.fft.irfft(np.exp(np.fft.rfft(spec)), n)[:4096]
    h[-1024:] *= np.linspace(1, 0, 1024)
    return h


def finish(job: tuple[dict, np.ndarray]) -> dict:
    t, model = job
    kind, midi, f0, x = t["kind"], t["midi"], t["f0"], t["x"]
    target = model @ basis(midi, t["strength"])
    correction = []
    for ch in (0, 1):
        total = np.zeros(int(np.isfinite(t["harm"][:, ch]).sum()))
        dry = x[:, ch].copy()
        # deux passes : la seconde corrige ce que le lissage du filtre a laissé
        for _ in range(2):
            now = harmonics(x[int(t["a"] * RATE) : int(t["b"] * RATE)], f0)[: len(total), ch]
            total = np.clip(total + target[: len(total)] - now, -MAX_CORRECTION, MAX_CORRECTION)
            x[:, ch] = fftconvolve(dry, room_filter(total, f0))[: len(x)]
        correction.append(float(np.mean(np.abs(total[:5]))))
    body = slice(int(t["a"] * RATE), int(t["b"] * RATE))
    x /= np.sqrt((x[body] ** 2).mean(0)) / np.sqrt((x[body] ** 2).mean())  # même volume des deux côtés
    level = float(np.sqrt((x[body] ** 2).mean()))
    env = envelope(x)
    alive = np.flatnonzero(env > level * 0.004)[-1] * 0.01
    x = x[: int((alive + 0.05) * RATE)]
    # attaque : instant où le son atteint la moitié de son niveau, celui que l'oreille prend pour le départ
    fine = np.sqrt(np.convolve((x ** 2).mean(1), np.ones(265) / 265, "same"))
    first = fine[: int(0.5 * RATE)]
    attack = float(np.argmax(first > 0.5 * (level if kind != "stac" else first.max()))) / RATE
    last = np.flatnonzero(fine > 0.5 * (np.median(fine[int(t["a"] * RATE) : int(len(fine) * 0.8)]) if kind != "stac" else first.max()))[-1] / RATE
    tail = max(attack + 0.02, last - (TAIL_LEAD if kind != "stac" else 0.03))
    end = last
    if kind != "stac" and last > HELD + 0.6:
        # 0,1 s de son de part et d'autre de la coupe : le raccord se fait à la lecture, jamais dessus
        cut, resume = int(HELD * RATE), int((tail - 0.1) * RATE)
        x = np.concatenate([x[:cut], x[resume:]])
        end, tail, last = HELD, HELD + 0.1, HELD + 0.1 + last - tail
    gain = min(TARGET_RMS / level, 0.95 / float(np.abs(x).max()))
    x = x * gain
    fade = int(0.1 * RATE)
    x[-fade:] *= np.linspace(1, 0, fade)[:, None]
    ready = float(np.argmax(envelope(x) > level * gain * 0.8) * 0.01)
    vib = []
    if kind in ("susvib", "expvib"):
        # sommets du vibrato (s), pour l'enchaîner d'une note liée à l'autre
        held = x[: int(min(end, HELD) * RATE)]
        y = sosfiltfilt(butter(2, [f0 * 0.85, f0 * 1.18], "bandpass", fs=RATE, output="sos"), held[:, 0])
        f = np.diff(np.unwrap(np.angle(hilbert(y))))
        f = sosfiltfilt(butter(2, [3, 8], "bandpass", fs=100, output="sos"), f[: len(f) // 441 * 441].reshape(-1, 441).mean(1))
        vib = [round(i * 0.01, 2) for i in range(20, len(f) - 5) if f[i] > f[i - 1] and f[i] >= f[i + 1] and f[i] > 0.3 * f[20:].std()]
    name = f"{kind}-{midi}-v{t['layer']}-{t['take']}.flac"
    pcm = np.round(x * 32767 + np.random.default_rng(midi).uniform(-0.5, 0.5, x.shape)).clip(-32768, 32767).astype("<i2")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE), "-ac", "2", "-i", "-",
                    "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact",
                    "-compression_level", "12", str(OUT / name)], input=pcm.tobytes(), check=True)
    row = {"file": name, "kind": kind, "midi": midi, "layer": t["layer"], "take": t["take"],
           "seconds": round(len(x) / RATE, 3), "cents": 0 if kind != "stac" else round(cents_off(x[body], f0), 1),
           "attack": round(attack, 4), "ready": round(ready, 3), "end": round(end, 3), "tail": round(tail, 3),
           "tailEnd": round(last, 3), "sourceDb": t["sourceDb"], "snr": t["snr"],
           "correction": round(max(correction), 1), "bytes": (OUT / name).stat().st_size}
    if kind == "stac":
        # plus long passage de volume régulier (2,5 dB) entre l'attaque et la fin : le seul qu'on peut répéter
        e = 20 * np.log10(np.sqrt(np.convolve((x ** 2).mean(1), np.ones(353) / 353, "same"))[::44] + 1e-9)
        lo, hi = int((attack + 0.012) * RATE / 44), int(min(last - 0.03, tail) * RATE / 44) + 1
        spans = [(j - i, i, j) for i in range(lo, hi) for j in range(i + 1, hi) if np.ptp(e[i : j + 1]) <= 2.5]
        if spans:
            _, i, j = max(spans)
            row["even"] = [round(i * 44 / RATE, 3), round(j * 44 / RATE, 3)]
    return {**row, "vib": vib} if vib else row


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    files = sorted(p for p in (Path(sys.argv[1]) / "Woodwinds/Flute").glob("*/*.wav") if NAME.search(p.name))
    key = lambda p: NAME.search(p.name).group(1, 2, 3, 4)
    layers = {p: sorted({int(NAME.search(q.name).group(5)) for q in files if key(q) == key(p)}) for p in files}
    OUT.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor() as pool:
        raw = list(pool.map(analyse, [(p, layers[p]) for p in files]))
        model = timbre_model([t for t in raw if t["kind"] != "expvib"])
        takes = sorted(pool.map(finish, [(t, model) for t in raw]), key=lambda t: (t["kind"], t["midi"], t["layer"], t["take"]))
    (OUT / "library.json").write_text(
        "[\n" + ",\n".join(json.dumps(t) for t in takes) + "\n]\n", encoding="utf-8")
    print(f"{len(takes)} prises, {sum(t['bytes'] for t in takes) / 1e6:.1f} Mo")
    print("dB par cran de 24 de force, harmoniques 1 à 8 :", model[:8, 3].round(1), "variation avec la hauteur :", model[:8, 4].round(1))
    for t in takes:
        print(" ".join(f"{k}={v}" for k, v in t.items() if k not in ("file", "vib", "bytes", "seconds")))


if __name__ == "__main__":
    main()
