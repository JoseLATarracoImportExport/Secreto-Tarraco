"""Efectos de sonido de la gala (pantalla grande) -> public/sfx/*.mp3. Sintetizados con numpy/scipy, sin samples ni licencias.
Uso: python intro/sfx.py   (necesita imageio-ffmpeg para pasar a mp3)"""
import os, subprocess, tempfile
import numpy as np
from scipy import signal
from scipy.io import wavfile
import imageio_ffmpeg

SR = 44100
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "sfx")
rng = np.random.default_rng(23)
PI2 = 2 * np.pi

def tt(n): return np.arange(n) / SR
def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def lp(f, o=2): return signal.butter(o, min(f, SR * 0.45), "low", fs=SR, output="sos")
def hp(f, o=2): return signal.butter(o, f, "high", fs=SR, output="sos")
def bp(a, b, o=2): return signal.butter(o, [a, min(b, SR * 0.45)], "band", fs=SR, output="sos")

def lp_sweep(x, f0, f1, blk=2048):
    out, zi, n = np.empty_like(x), None, len(x)
    for i in range(0, n, blk):
        sos = lp(f0 * (f1 / f0) ** (i / n))
        if zi is None: zi = signal.sosfilt_zi(sos) * x[i]
        out[i:i + blk], zi = signal.sosfilt(sos, x[i:i + blk], zi=zi)
    return out

# ---- sonidos base ----
def bell(f, dur=1.8, vel=1.0):
    """Campana de cristal: parciales inarmónicos con caída distinta; ataque sin clic."""
    t = tt(int(dur * SR)); x = 0
    for r, a, d in ((1, 1, 2.0), (2.0, .45, 3.0), (2.76, .28, 4.2), (4.07, .14, 6), (5.4, .08, 8)):
        x = x + a * np.sin(PI2 * f * r * t) * np.exp(-t * d)
    return x * (1 - np.exp(-t * 1200)) * vel

def saw(f, n): return signal.sawtooth(PI2 * f * tt(n))

def brass(f, dur, vel=1.0):
    """Metal cálido: 3 sierras desafinadas con el filtro abriéndose al atacar."""
    n = int(dur * SR); x = sum(saw(f * 2 ** (d / 1200), n) for d in (-8, 0, 8)) / 3
    x = lp_sweep(x, 500, 3200)
    t = tt(n); return x * np.clip(t / 0.04, 0, 1) * np.exp(-t * 1.6) * vel

def whoosh(dur, lo=200, hi=4000, up=True):
    n = int(dur * SR); x = lp_sweep(rng.standard_normal(n), lo, hi) if up else lp_sweep(rng.standard_normal(n), hi, lo)
    u = np.linspace(0, 1, n)
    env = (np.sin(u * np.pi / 2) ** 2.5 if up else (1 - u) ** 1.5) * (1 - np.clip((u - .9) / .1, 0, 1))
    return x * env

def boom(dur=1.8, f0=70, f1=34, nz=0.6):
    t = tt(int(dur * SR)); f = f1 + (f0 - f1) * np.exp(-t * 7)
    sub = np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 2.2)
    n = lp_sweep(rng.standard_normal(len(t)), 900, 200) * np.exp(-t * 8) * nz
    return sub + n

def sparkle(dur=1.6, n=14, lo=3000, hi=9500):
    out = np.zeros(int(dur * SR))
    for _ in range(n):
        f = rng.uniform(lo, hi); s = int(rng.uniform(0, .5) * SR); t = tt(len(out) - s)
        out[s:] += np.sin(PI2 * f * t) * np.exp(-t * rng.uniform(4, 9)) * rng.uniform(.3, 1)
    return out * 0.2

def crash(dur=2.4, g=1.0):
    t = tt(int(dur * SR)); return signal.sosfilt(hp(4500), rng.standard_normal(len(t))) * np.exp(-t * 2.2) * g

def riser(dur):
    n = int(dur * SR); u = np.linspace(0, 1, n)
    nz = lp_sweep(rng.standard_normal(n), 300, 9000) * u ** 2
    tone = np.sin(PI2 * np.cumsum(180 * 2 ** (u * 2.3)) / SR) * u ** 3 * 0.35
    return nz * 0.8 + tone

def timpani(dur=1.0, f=95):
    t = tt(int(dur * SR)); fr = f * (1 + 0.5 * np.exp(-t * 30))
    return (np.sin(PI2 * np.cumsum(fr) / SR) * np.exp(-t * 4.5) + 0.25 * signal.sosfilt(bp(200, 900), rng.standard_normal(len(t))) * np.exp(-t * 25))

# ---- mezcla con reverb ----
def reverb_ir(sec):
    n = int(sec * SR); t = tt(n); ir = rng.standard_normal((2, n)) * np.exp(-t * (4.6 / sec))
    for c in range(2): ir[c] = signal.sosfilt(lp(5500), ir[c])
    ir[:, :int(.015 * SR)] *= np.linspace(0, 1, int(.015 * SR))
    return ir / np.sqrt((ir ** 2).sum(axis=1, keepdims=True))

def render(events, length, wet=0.25, rev=1.6, peak=0.85):
    N = int((length + rev) * SR); L = np.zeros((2, N))
    for t0, x, g, pan in events:
        i = int(t0 * SR); x = x[: N - i]; a = (pan + 1) * np.pi / 4
        L[0, i:i + len(x)] += x * g * np.cos(a); L[1, i:i + len(x)] += x * g * np.sin(a)
    ir = reverb_ir(rev)
    W = np.stack([signal.fftconvolve(L[c], ir[c])[:N] for c in range(2)])
    m = L + W * wet
    m = signal.sosfilt(hp(35), m, axis=1)
    m = m[:, : int((length + rev * 0.6) * SR)]
    m = np.tanh(m * 1.15) / np.tanh(1.15)
    m *= np.minimum(1, (m.shape[1] - np.arange(m.shape[1])) / (0.25 * SR))
    return m * (peak / max(np.abs(m).max(), 1e-6))

FX = {}
# conexiones al QR: pop suave de tres alturas
for i, f in enumerate((784, 880, 1047), 1):
    t = tt(int(.25 * SR)); fr = f * (0.82 + 0.18 * (1 - np.exp(-t * 70)))
    pop = np.sin(PI2 * np.cumsum(fr) / SR) * np.exp(-t * 20) * (1 - np.exp(-t * 1500))
    FX["join%d" % i] = render([(0, pop, 1, 0), (0.02, bell(f * 2, .6), .25, 0)], .5, 0.15, 0.8, 0.28)
# sala de espera: campanitas ascendentes de bienvenida
FX["lobby"] = render([(k * .12, bell(mtof(m), 2.0), g, p) for k, (m, g, p) in enumerate(((76, 1, -.3), (79, .9, .2), (84, .8, -.1), (88, .7, .3)))] + [(.3, sparkle(1.6, 8), 1, 0)], 2.0, 0.4, 2.0, 0.6)
# presentación del premio: oleada + golpe suave + brillo
FX["category"] = render([(0, whoosh(.9, 250, 3800), .55, 0), (.88, boom(1.8, 62, 36, .4), .6, 0), (.9, bell(mtof(72), 2.0), .35, -.2), (.9, bell(mtof(79), 2.0), .28, .2), (.92, sparkle(1.6, 12), 1, 0)], 2.4, 0.3, 1.8, 0.7)
# cada nominado: swish corto + campana
FX["nominee"] = render([(0, whoosh(.32, 400, 4500), .45, -.3), (.3, bell(mtof(81), 1.4), .55, 0), (.34, bell(mtof(88), 1.2), .22, .25)], 1.5, 0.25, 1.2, 0.55)
# se abre la votación: ding-ding-DING ascendente
FX["open"] = render([(0, whoosh(.3, 500, 5000), .4, 0)] + [(k * .115 + .05, bell(mtof(m), 1.8), g, p) for k, (m, g, p) in enumerate(((79, .8, -.3), (84, .9, .2), (88, 1.1, 0)))] + [(.28, boom(1.2, 80, 50, .3), .35, 0), (.3, sparkle(1.8, 14), 1, 0)], 2.2, 0.35, 1.8, 0.8)
# cuenta atrás: tic de madera y tic más agudo
t = tt(int(.14 * SR))
tick = signal.sosfilt(bp(900, 2600), rng.standard_normal(len(t))) * np.exp(-t * 90) * 0.9 + np.sin(PI2 * 950 * t) * np.exp(-t * 60) * 0.5
FX["tick"] = render([(0, tick, 1, 0)], .15, 0.08, .5, 0.4)
FX["tick2"] = render([(0, tick * .7, 1, 0), (0, bell(mtof(91), .5), .5, 0)], .3, 0.12, .6, 0.55)
# un voto entra: toque levísimo
FX["vote"] = render([(0, bell(1480, .35), 1, 0)], .35, 0.1, .5, 0.18)
# votación cerrada: golpe grave + cierre metálico
t = tt(int(.2 * SR)); clack = signal.sosfilt(bp(500, 4200), rng.standard_normal(len(t))) * np.exp(-t * 45)
FX["lock"] = render([(0, boom(1.4, 95, 40, .5), .9, 0), (0, clack, .5, 0), (.1, clack * .6, .4, .1)], 1.5, 0.2, 1.0, 0.8)
# ganador: subida breve -> golpe + acorde luminoso + destellos
chordC = [48, 55, 60, 64, 67, 72]
FX["win"] = render([(0, riser(.46), .55, 0), (.45, boom(2.4, 70, 36, .6), 1.0, 0), (.45, crash(2.6, .32), 1, 0)]
    + [(.46, brass(mtof(m), 2.8), .13, (-.5, .5, -.25, .25, 0, .1)[i]) for i, m in enumerate(chordC)]
    + [(.5 + k * .12, bell(mtof(m), 2.4), .5, ((-.3, .3)[k % 2])) for k, m in enumerate((84, 88, 91, 96))]
    + [(.55, sparkle(2.4, 18), 1, 0)], 4.2, 0.3, 2.2, 0.9)
# final de la gala: tres acordes crecientes con timbales y remate
ev = []
for t0, chord, g in ((0, [41, 53, 57, 60, 65], .7), (1.35, [43, 55, 59, 62, 67], .8), (2.7, [48, 55, 60, 64, 67, 72], 1.0)):
    ev += [(t0, timpani(1.2), .6 * g, 0)] + [(t0 + .01, brass(mtof(m), 2.2), .13 * g, (-.5, .5, -.25, .25, 0, .1)[i % 6]) for i, m in enumerate(chord)]
ev += [(2.7, boom(3, 66, 33, .5), .9, 0), (2.7, crash(3.2, .4), 1, 0)]
ev += [(2.8 + k * .1, bell(mtof(m), 2.6), .5, ((-.3, .3)[k % 2])) for k, m in enumerate((84, 88, 91, 96, 100))] + [(2.85, sparkle(3, 24), 1, 0)]
FX["final"] = render(ev, 6.0, 0.3, 2.5, 0.9)

os.makedirs(OUT, exist_ok=True)
ff = imageio_ffmpeg.get_ffmpeg_exe()
tot = 0
for name, m in FX.items():
    tmp = os.path.join(tempfile.gettempdir(), "sfx_%s.wav" % name)
    wavfile.write(tmp, SR, (m.T * 32767).astype(np.int16))
    out = os.path.join(OUT, name + ".mp3")
    subprocess.run([ff, "-y", "-loglevel", "error", "-i", tmp, "-codec:a", "libmp3lame", "-b:a", "128k", out], check=True)
    os.remove(tmp); sz = os.path.getsize(out); tot += sz
    print("%-9s %.2f s  pico %.2f  %5d KB" % (name, m.shape[1] / SR, np.abs(m).max(), sz // 1024))
print("total %d KB" % (tot // 1024))
