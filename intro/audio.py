"""Genera la música + efectos de sonido del intro (sin voz) -> intro/work/musica.wav. Todo sintetizado con numpy/scipy, sin samples ni licencias."""
import os, sys
import numpy as np
from scipy import signal
from scipy.io import wavfile

sys.path.insert(0, os.path.dirname(__file__))
from guion import *

HERE = os.path.dirname(os.path.abspath(__file__))
N = int((DUR + 2.5) * SR)
rng = np.random.default_rng(11)
PI2 = 2 * np.pi


def tt(n): return np.arange(n) / SR
def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def sos_lp(f, o=2): return signal.butter(o, min(f, SR * 0.45), "low", fs=SR, output="sos")
def sos_hp(f, o=2): return signal.butter(o, f, "high", fs=SR, output="sos")
def sos_bp(a, b, o=2): return signal.butter(o, [a, min(b, SR * 0.45)], "band", fs=SR, output="sos")


def lp_sweep(x, f0, f1, o=2, blk=2048):
    """Paso bajo cuyo corte va de f0 a f1 (escala logarítmica) a lo largo de la señal."""
    out, zi, n = np.empty_like(x), None, len(x)
    for i in range(0, n, blk):
        sos = sos_lp(f0 * (f1 / f0) ** (i / n), o)
        if zi is None: zi = signal.sosfilt_zi(sos) * x[i]
        out[i:i + blk], zi = signal.sosfilt(sos, x[i:i + blk], zi=zi)
    return out


class Bus:
    def __init__(self): self.b = np.zeros((2, N), np.float32)
    def add(self, x, t0, g=1.0, pan=0.0):
        i = int(t0 * SR)
        if i < 0 or i >= N: return
        x = x[: N - i]
        a = (pan + 1) * np.pi / 4  # reparto de potencia constante
        self.b[0, i:i + len(x)] += x * g * np.cos(a)
        self.b[1, i:i + len(x)] += x * g * np.sin(a)


def env_ar(n, att, rel_start, rel):
    t = tt(n)
    e = np.clip(t / max(att, 1e-3), 0, 1) ** 2
    return e * np.clip(1 - (t - rel_start) / max(rel, 1e-3), 0, 1)


def saw(f, n, ph0=0.0): return signal.sawtooth(PI2 * f * tt(n) + ph0)


# ---------- sonidos base (se generan una vez) ----------
def make_kick():
    t = tt(int(.5 * SR)); f = 42 + 110 * np.exp(-t * 30)
    return np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 8) + 0.25 * np.sin(PI2 * 1800 * t) * np.exp(-t * 400)

def make_snare():
    t = tt(int(.35 * SR)); n = signal.sosfilt(sos_bp(1200, 9000), rng.standard_normal(len(t)))
    return 0.8 * n * np.exp(-t * 16) + 0.5 * np.sin(PI2 * 185 * t) * np.exp(-t * 28)

def make_hat():
    t = tt(int(.09 * SR)); return signal.sosfilt(sos_hp(7500, 3), rng.standard_normal(len(t))) * np.exp(-t * 55)

def make_crash():
    t = tt(int(4 * SR)); return signal.sosfilt(sos_hp(4500, 2), rng.standard_normal(len(t))) * np.exp(-t * 1.5)

def make_boom(strength):
    t = tt(int(3.2 * SR)); f = 32 + 70 * np.exp(-t * 7)
    sub = np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 1.3)
    nz = signal.sosfilt(sos_lp(600, 2), rng.standard_normal(len(t))) * np.exp(-t * 6)
    top = signal.sosfilt(sos_bp(900, 7000), rng.standard_normal(len(t))) * np.exp(-t * 14) * 0.6
    return (sub * 1.0 + nz * 0.8 + top) * strength

def make_hit(strength):
    t = tt(int(.7 * SR)); f = 48 + 90 * np.exp(-t * 22)
    th = np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 7)
    nz = signal.sosfilt(sos_bp(500, 6000), rng.standard_normal(len(t))) * np.exp(-t * 20) * 0.7
    return (th + nz) * strength

def make_tick(strength):
    t = tt(int(.06 * SR)); return (np.sin(PI2 * 2400 * t) * np.exp(-t * 120) + 0.4 * np.sin(PI2 * 4800 * t) * np.exp(-t * 200)) * strength * 0.5

def make_pop(strength):
    t = tt(int(.25 * SR)); f = 420 + 700 * (1 - np.exp(-t * 40))
    return np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 22) * strength * 0.5

def make_whoosh(strength, dur=0.9):
    n = int(dur * SR); nz = rng.standard_normal(n)
    x = lp_sweep(nz, 250, 6500, 2)
    t = np.linspace(0, 1, n)
    env = np.sin(np.clip(t, 0, 1) * np.pi / 2) ** 2.5 * (1 - np.clip((t - 0.88) / 0.12, 0, 1))
    return x * env * strength * 0.9

def make_sparkle(strength):
    n = int(2.2 * SR); out = np.zeros(n)
    for _ in range(22):
        f = rng.uniform(2200, 9500); s = int(rng.uniform(0, .5) * SR); tl = tt(n - s)
        out[s:] += np.sin(PI2 * f * tl) * np.exp(-tl * rng.uniform(3, 7)) * rng.uniform(.3, 1)
    # tono ascendente "luz"
    t = tt(int(.5 * SR)); out[: len(t)] += np.sin(PI2 * np.cumsum(500 + 3500 * (t / .5) ** 2) / SR) * np.exp(-t * 6) * 1.2
    return out * strength * 0.18

def make_riser(strength, dur):
    n = int(dur * SR); t = np.linspace(0, 1, n)
    nz = lp_sweep(rng.standard_normal(n), 200, 11000, 2) * t ** 2.2
    tone = np.sin(PI2 * np.cumsum(110 * 2 ** (t * 3.2)) / SR) * t ** 3 * 0.35
    return (nz * 0.9 + tone) * strength * 0.8


SAMPLES = {"kick": make_kick(), "snare": make_snare(), "hat": make_hat(), "crash": make_crash()}

# ---------- armonía ----------
CH = {"Am": [45, 52, 57, 60, 64], "F": [41, 48, 53, 57, 60], "C": [48, 55, 60, 64, 67], "G": [43, 50, 55, 59, 62]}
CICLO = ["Am", "F", "C", "G"]
FINAL = [(T_TITLE, "C"), (T_GALA, "F"), (T_GALA + 2.0, "G"), (T_GALA + 3.3, "C")]


def tramos():
    s = [(0.0, T_BEAT0, "Am")]
    t, i = T_BEAT0, 0
    while t < T_TITLE:
        s.append((t, min(t + 4.0, T_TITLE), CICLO[i % 4])); t += 4.0; i += 1
    for k, (t0, c) in enumerate(FINAL):
        s.append((t0, FINAL[k + 1][0] if k + 1 < len(FINAL) else DUR + 1.5, c))
    return s


def chord_at(t):
    for t0, t1, c in tramos():
        if t0 <= t < t1: return c
    return "C"


# ---------- construcción ----------
drive = Bus()   # pasa por el "apagón" previo al golpe final
fx = Bus()      # efectos: no se apagan
dry_fx = Bus()

# Dron grave + pads
t = tt(N)
drone = np.sin(PI2 * 55 * t) + 0.45 * np.sin(PI2 * 110.4 * t) + signal.sosfilt(sos_lp(160, 2), saw(55.2, N)) * 0.6
drone *= np.clip(t / 6, 0, 1) ** 1.5 * (0.16 + 0.10 * (t > T_BEAT0)) * (1 + 0.15 * np.sin(PI2 * 0.25 * t))
drive.add(drone, 0, 1, 0)

for t0, t1, c in tramos():
    notes = CH[c][:2] if t0 < T_BEAT0 else CH[c]
    g = 0.035 if t0 < T_BEAT0 else (0.065 if t0 >= T_TITLE else 0.05)
    dur = t1 - t0 + 1.6; n = int(dur * SR)
    for j, m in enumerate(notes):
        f = mtof(m)
        s = sum(saw(f * 2 ** (d / 1200), n, rng.uniform(0, 6)) for d in (-9, 0, 9)) / 3
        s = signal.sosfilt(sos_lp(900 if t0 < T_BEAT0 else 1800, 2), s)
        drive.add(s * env_ar(n, 1.0, t1 - t0 - 0.2, 1.6), t0, g, pan=(-0.6, 0.6, -0.3, 0.3, 0)[j % 5])

# Arpegio de plucks (corcheas con retardo)
def pluck(f):
    n = int(.45 * SR); t = tt(n)
    x = 0.6 * saw(f, n) + 0.4 * saw(f * 1.006, n)
    return signal.sosfilt(sos_lp(3200, 2), x) * np.exp(-t * 9)

arp = Bus(); PAT = [0, 2, 1, 3, 2, 1, 3, 2]; step = BEAT / 4
cache = {}
t0 = 10.4
k = 0
while t0 < T_TITLE + 8:
    if T_DIP <= t0 < T_TITLE: t0 += step; continue
    c = chord_at(t0); notes = CH[c]
    tones = [m + 12 for m in notes[1:]]
    m = tones[PAT[k % 8] % 4] + (12 if t0 < T_BEAT0 else 0) - (12 if t0 < T_BEAT0 else 0)
    if m not in cache: cache[m] = pluck(mtof(m))
    if t0 < T_BEAT0: lvl = 0.07
    elif t0 < T_VEREDICTO: lvl = 0.10
    elif t0 < T_TITLE: lvl = 0.13
    else: lvl = 0.16
    arp.add(cache[m], t0, lvl * (1.3 if k % 4 == 0 else 0.85), pan=np.sin(k * 0.7) * 0.5)
    t0 += step; k += 1
# retardo ping-pong de corchea con puntillo
dl = int(BEAT * 0.75 * SR)
for r in (1, 2, 3):
    g = 0.42 ** r
    arp.b[0, dl * r:] += arp.b[1, :N - dl * r] * g
    arp.b[1, dl * r:] += arp.b[0, :N - dl * r] * g
drive.b += arp.b

# Percusión
def hit_sample(bus, name, t, vol, pan=0.0): bus.add(SAMPLES[name], t, vol, pan)

# latido inicial
for i, tb in enumerate(np.arange(1.0, T_FLASH_OPEN, 1.0)):
    v = 0.25 + 0.5 * tb / T_FLASH_OPEN
    hit_sample(drive, "kick", tb, v); hit_sample(drive, "kick", tb + 0.28, v * 0.6)
for tb in np.arange(T_FLASH_OPEN, T_BEAT0, BEAT):
    hit_sample(drive, "kick", tb, 0.45)
# ritmo principal
tb = T_BEAT0; i = 0
while tb < T_DIP:
    hit_sample(drive, "kick", tb, 0.72)
    if i % 2 == 1 and tb >= 16.0 and tb < 49.0: hit_sample(drive, "snare", tb, 0.45, 0.1)
    if tb >= 20.0 and tb < 49.0: hit_sample(drive, "hat", tb + BEAT / 2, 0.22, 0.3)
    tb += BEAT; i += 1
# redoble antes del apagón
t_r, gap = 49.3, 0.25
while t_r < T_DIP:
    hit_sample(drive, "snare", t_r, 0.25 + 0.5 * (t_r - 49.3) / (T_DIP - 49.3))
    t_r += gap; gap = max(gap * 0.88, 0.05)
# tras el golpe final
tb = T_TITLE; i = 0
while tb < DUR + 1:
    hit_sample(drive, "kick", tb, 0.75)
    if i % 2 == 1: hit_sample(drive, "snare", tb, 0.5, 0.1)
    hit_sample(drive, "hat", tb + BEAT / 2, 0.25, 0.3)
    tb += BEAT; i += 1
hit_sample(fx, "crash", T_TITLE, 0.45)

# latidos en el apagón
for tb, v in ((T_DIP + 0.45, 0.5), (T_DIP + 0.95, 0.6), (T_DIP + 1.28, 0.7)):
    hit_sample(fx, "kick", tb, v)

# Efectos de sonido
for t_ev, kind, s in eventos():
    if kind == "boom": fx.add(make_boom(s), t_ev, 0.8, 0)
    elif kind == "hit": fx.add(make_hit(s), t_ev, 0.6, rng.uniform(-.3, .3))
    elif kind == "tick": fx.add(make_tick(s), t_ev, 0.8, rng.uniform(-.4, .4))
    elif kind == "pop": fx.add(make_pop(s), t_ev, 0.8, rng.uniform(-.7, .7))
    elif kind == "sparkle": fx.add(make_sparkle(s), t_ev, 1.0, rng.uniform(-.5, .5))
    elif kind == "whoosh":
        d = 0.9 if s >= 0.5 else 0.6
        w = make_whoosh(s, d)
        fx.add(w, t_ev - d, 0.7, rng.uniform(-.5, .5))
    elif kind == "riser":
        d = 1.6 if s < 0.6 else 2.6   # riser corto antes del primer estallido, largo antes del apagón
        fx.add(make_riser(s, d), t_ev, 0.9, 0)

# "Apagón" de la parte musical justo antes del golpe final
tt_ = tt(N)
g = np.ones(N)
g[(tt_ >= T_DIP) & (tt_ < T_TITLE - 0.03)] = 0.0
g = np.convolve(g, np.ones(int(.08 * SR)) / int(.08 * SR), mode="same")
drive.b *= g

# Reverb (respuesta sintética) sobre música y efectos
def reverb_ir(sec=2.6):
    n = int(sec * SR); t = tt(n)
    ir = rng.standard_normal((2, n)) * np.exp(-t * 2.4)
    for ch in range(2): ir[ch] = signal.sosfilt(sos_lp(5500, 2), ir[ch])
    ir[:, :int(0.02 * SR)] *= np.linspace(0, 1, int(0.02 * SR))
    return (ir / np.sqrt((ir ** 2).sum(axis=1, keepdims=True))).astype(np.float32)

IR = reverb_ir()
def conv(x): return np.stack([signal.fftconvolve(x[c], IR[c])[:N] for c in range(2)])

wet = conv(drive.b * 0.35 + fx.b * 0.3)
mix = drive.b + fx.b + wet * 0.8

# Master: quita sub inaudible, limita suave y normaliza
mix = signal.sosfilt(sos_hp(28, 2), mix, axis=1)
mix = np.tanh(mix * 1.25) / np.tanh(1.25)
f_out = np.clip((DUR - tt_) / 1.6, 0, 1)   # fundido final junto al del vídeo
mix *= f_out
mix /= np.abs(mix).max() / 0.89

os.makedirs(os.path.join(HERE, "work"), exist_ok=True)
wavfile.write(os.path.join(HERE, "work", "musica.wav"), SR, (mix.T[: int(DUR * SR)] * 32767).astype(np.int16))
print("ok musica.wav  pico=%.2f  rms=%.3f" % (np.abs(mix).max(), np.sqrt((mix ** 2).mean())))
