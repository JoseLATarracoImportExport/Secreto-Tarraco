"""Música épica del ganador de cada premio -> public/sfx/ganador.mp3 (~14 s + cola). Moderna: subida con redoble, golpe seco, "drop" con bombo, palmas,
bajo, acordes que laten con el bombo (sidechain), arpegio, melodía heroica y remate final. Misma armonía y tempo (120 BPM) que la intro de la gala.
Sintetizada con numpy/scipy, sin samples. Uso: python intro/ganador.py   (necesita imageio-ffmpeg para pasar a mp3)

Tiempos (los usa public/screen.js): el golpe cae en T_HIT = 3.0 s; el remate final en 11.0 s."""
import os, subprocess, tempfile
import numpy as np
from scipy import signal
from scipy.io import wavfile
import imageio_ffmpeg

SR = 44100
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "sfx", "ganador.mp3")
rng = np.random.default_rng(5)
PI2 = 2 * np.pi
BEAT = 0.5                      # 120 BPM
T_HIT, T_END = 3.0, 11.0        # golpe y remate
LEN = T_END + 3.2               # música + cola de reverb
N = int(LEN * SR)

def tt(n): return np.arange(n) / SR
def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def lp(f, o=2): return signal.butter(o, min(f, SR * 0.45), "low", fs=SR, output="sos")
def hp(f, o=2): return signal.butter(o, f, "high", fs=SR, output="sos")
def bp(a, b, o=2): return signal.butter(o, [a, min(b, SR * 0.45)], "band", fs=SR, output="sos")

class Bus:
    def __init__(self): self.b = np.zeros((2, N))
    def add(self, x, t0, g=1.0, pan=0.0):
        i = int(t0 * SR)
        if i >= N: return
        x = x[: N - i]; a = (pan + 1) * np.pi / 4
        self.b[0, i:i + len(x)] += x * g * np.cos(a); self.b[1, i:i + len(x)] += x * g * np.sin(a)

dry, wet, pump = Bus(), Bus(), Bus()   # dry: bombo/bajo sin reverb · wet: con reverb · pump: parte que "late" con el bombo (sidechain)

# ---------- sonidos ----------
def lp_sweep(x, f0, f1, blk=2048):
    out, zi, n = np.empty_like(x), None, len(x)
    for i in range(0, n, blk):
        sos = lp(f0 * (f1 / f0) ** (i / n))
        if zi is None: zi = signal.sosfilt_zi(sos) * x[i]
        out[i:i + blk], zi = signal.sosfilt(sos, x[i:i + blk], zi=zi)
    return out

def kick():
    t = tt(int(.42 * SR)); f = 46 + 110 * np.exp(-t * 32)
    body = np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 7.5)
    click = signal.sosfilt(bp(2500, 8000), rng.standard_normal(len(t))) * np.exp(-t * 180) * .25
    return (body + click) * (1 - np.exp(-t * 900))

def clap():
    out = np.zeros(int(.3 * SR)); t = tt(len(out))
    nz = signal.sosfilt(bp(1100, 3600), rng.standard_normal(len(t)))
    for d in (0, .011, .023): out[int(d * SR):] += (nz * np.exp(-np.maximum(t - d, 0) * 85))[: len(out) - int(d * SR)] * (1 if d == .023 else .6)
    return out * np.exp(-t * 14)

def hat(open_=False):
    t = tt(int((.22 if open_ else .06) * SR))
    return signal.sosfilt(hp(7500), rng.standard_normal(len(t))) * np.exp(-t * (16 if open_ else 70))

def snare():
    t = tt(int(.2 * SR))
    return (signal.sosfilt(bp(1500, 7000), rng.standard_normal(len(t))) * .8 + np.sin(PI2 * 190 * t) * .4 * np.exp(-t * 40)) * np.exp(-t * 20)

def crash(dur=3.0):
    t = tt(int(dur * SR)); return signal.sosfilt(hp(4000), rng.standard_normal(len(t))) * np.exp(-t * 1.8) * (1 - np.exp(-t * 500))

def boom(dur=2.6):
    t = tt(int(dur * SR)); f = 34 + 60 * np.exp(-t * 6)
    return np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 1.7) + lp_sweep(rng.standard_normal(len(t)), 900, 150) * np.exp(-t * 9) * .5

def riser(dur):
    n = int(dur * SR); u = np.linspace(0, 1, n)
    nz = lp_sweep(rng.standard_normal(n), 250, 11000) * u ** 2.2
    tone = np.sin(PI2 * np.cumsum(220 * 2 ** (u * 2.6)) / SR) * u ** 3 * .3
    return nz * .9 + tone

def supersaw(f, dur, rel=.25, cut=4800):
    n = int((dur + rel) * SR); t = tt(n)
    s = sum(signal.sawtooth(PI2 * f * 2 ** (d / 1200) * t + rng.uniform(0, 6)) for d in (-18, -11, -5, 0, 5, 11, 18)) / 7
    s = signal.sosfilt(lp(cut, 2), s)
    return s * np.clip(t / .012, 0, 1) * np.clip((dur + rel - t) / rel, 0, 1)

def pluck(f):
    n = int(.4 * SR); t = tt(n)
    x = .6 * signal.sawtooth(PI2 * f * t) + .4 * signal.sawtooth(PI2 * f * 1.006 * t)
    return signal.sosfilt(lp(3800, 2), x) * np.exp(-t * 11) * (1 - np.exp(-t * 900))

def bell(f, dur=2.2):
    t = tt(int(dur * SR)); x = 0
    for r, a, d in ((1, 1, 2.0), (2.0, .4, 3.0), (2.76, .25, 4.2), (4.07, .12, 6)):
        x = x + a * np.sin(PI2 * f * r * t) * np.exp(-t * d)
    return x * (1 - np.exp(-t * 1000))

def lead(f, dur):
    n = int((dur + .2) * SR); t = tt(n); vib = 1 + .004 * np.sin(PI2 * 5.5 * t) * np.clip(t / .3, 0, 1)
    s = sum(signal.sawtooth(PI2 * np.cumsum(f * vib * 2 ** (d / 1200)) / SR) for d in (-9, 0, 9)) / 3
    s = signal.sosfilt(lp(4200, 2), s)
    return s * np.clip(t / .015, 0, 1) * np.clip((dur + .2 - t) / .2, 0, 1)

def bass(f, dur):
    n = int(dur * SR); t = tt(n)
    x = np.sin(PI2 * f * t) + .5 * signal.sosfilt(lp(260, 2), signal.sawtooth(PI2 * f * t))
    return x * np.clip(t / .006, 0, 1) * np.clip((dur - t) / .03, 0, 1)

K, CL, HC, HO, SN = kick(), clap(), hat(False), hat(True), snare()

# ---------- 1) subida (0 - 3 s): riser + redoble que se acelera, y un respiro justo antes del golpe ----------
R = riser(T_HIT - .1); wet.add(R, 0, .5, 0)
t, k = 0.0, 0
while t < T_HIT - .12:
    step = BEAT / 2 if t < 1.5 else (BEAT / 4 if t < 2.5 else BEAT / 8)
    wet.add(SN, t, .12 + .5 * (t / T_HIT) ** 1.5, np.sin(k) * .3); t += step; k += 1
wet.add(crash(1.2)[::-1][: int(1.2 * SR)] * .5, T_HIT - 1.3, .4, 0)   # platillo invertido
for i, m in enumerate((57, 60, 64)):                                   # acorde Am que se abre antes del golpe
    wet.add(supersaw(mtof(m), 2.4, .1, 2200) * np.linspace(0, 1, int(2.5 * SR))[: int((2.4 + .1) * SR)], 0.5, .05, (-.4, 0, .4)[i])
# silencio de medio segundo de reverb: se corta la subida en seco
for bus in (wet,): bus.b[:, int((T_HIT - .07) * SR): int(T_HIT * SR)] *= np.linspace(1, 0, int(.07 * SR))

# ---------- 2) golpe (3.0 s) ----------
dry.add(boom(), T_HIT, .75, 0); wet.add(crash(3.4), T_HIT, .55, 0)
dry.add(K, T_HIT, 1.0, 0)
CHORDS = [[60, 64, 67, 72], [59, 62, 67, 71], [60, 64, 69, 72], [57, 60, 65, 69]]   # C · G · Am · F (agudos)
ROOTS = [36, 31, 33, 29]
MEL = [  # (beat, midi, beats) por compás: motivo heroico
    [(0, 79, 1.5), (1.5, 84, .5), (2, 88, 2)],
    [(0, 86, 1.5), (1.5, 83, .5), (2, 79, 2)],
    [(0, 81, 1.5), (1.5, 84, .5), (2, 88, 2)],
    [(0, 89, 1), (1, 88, 1), (2, 84, 2)],
]
bars = int((T_END - T_HIT) / (4 * BEAT))   # 4 compases
for bar in range(bars):
    c = bar % 4; t0 = T_HIT + bar * 4 * BEAT
    for i, m in enumerate(CHORDS[c]):                                   # acordes de supersierra (laten con el bombo)
        pump.add(supersaw(mtof(m), 4 * BEAT - .05, .3), t0, .07, (-.5, .5, -.25, .25)[i])
    pump.add(supersaw(mtof(CHORDS[c][0] - 12), 4 * BEAT - .05, .3, 1500), t0, .09, 0)
    for s in range(8):                                                  # bajo a corcheas
        if s % 2 == 0 or s in (3, 7): dry.add(bass(mtof(ROOTS[c] + (12 if s in (3, 7) else 0)), BEAT * .45), t0 + s * BEAT / 2, .26, 0)
    for s in range(16):                                                 # arpegio a semicorcheas
        tones = [m + 12 for m in CHORDS[c]]
        m = tones[(0, 1, 2, 3, 2, 1, 3, 2)[s % 8]]
        pump.add(pluck(mtof(m)), t0 + s * BEAT / 4, .05 + .02 * (s % 4 == 0), np.sin(s * .8 + bar) * .6)
    for b in range(4):                                                  # percusión
        tb = t0 + b * BEAT
        dry.add(K, tb, .95, 0)
        if b % 2 == 1: wet.add(CL, tb, .5, .15); dry.add(SN, tb, .18, 0)
        wet.add(HO, tb + BEAT / 2, .13, .35)
        if bar >= 1: wet.add(HC, tb + BEAT / 4, .05, -.3); wet.add(HC, tb + 3 * BEAT / 4, .05, .3)
    for (b0, m, d) in MEL[c]:                                           # melodía: sierra + campana
        tm = t0 + b0 * BEAT
        wet.add(lead(mtof(m), d * BEAT * .96), tm, .13, 0)
        wet.add(bell(mtof(m + 12), 1.8), tm, .05, .2)

# ---------- 3) remate final (11.0 s): acorde enorme, timbal, campanas ascendentes ----------
dry.add(boom(3.2), T_END, .85, 0); wet.add(crash(3.2), T_END, .6, 0); dry.add(K, T_END, 1.0, 0)
for i, m in enumerate((48, 55, 60, 64, 67, 72, 76)):
    wet.add(supersaw(mtof(m), 2.2, .9, 3600), T_END, .11, (-.6, .6, -.3, .3, 0, -.15, .15)[i])
for k, m in enumerate((84, 88, 91, 96, 100)):
    wet.add(bell(mtof(m), 2.8), T_END + .02 + k * .09, .24, (-.4, .4)[k % 2])
for k in range(22):                                                     # destellos
    f = rng.uniform(3500, 9500); s0 = T_END + rng.uniform(0, 1.8); tt_ = tt(int(.7 * SR))
    wet.add(np.sin(PI2 * f * tt_) * np.exp(-tt_ * rng.uniform(5, 10)) * rng.uniform(.3, 1), s0, .09, rng.uniform(-.8, .8))

# ---------- sidechain: lo que "late" se agacha en cada bombo ----------
duck = np.ones(N)
for tb in np.arange(T_HIT, T_END, BEAT):
    i = int(tb * SR); u = tt(min(int(.5 * SR), N - i)); duck[i:i + len(u)] = np.minimum(duck[i:i + len(u)], 1 - .8 * np.exp(-u * 11))
pump.b *= duck
wetmix = wet.b + pump.b

# ---------- reverb + mezcla ----------
rev = 2.6; n = int(rev * SR); t = tt(n)
ir = rng.standard_normal((2, n)) * np.exp(-t * (4.6 / rev))
for c in range(2): ir[c] = signal.sosfilt(lp(6000), ir[c])
ir[:, :int(.012 * SR)] *= np.linspace(0, 1, int(.012 * SR)); ir /= np.sqrt((ir ** 2).sum(axis=1, keepdims=True))
tail = np.stack([signal.fftconvolve(wetmix[c], ir[c])[:N] for c in range(2)])
m = dry.b + wetmix + tail * .35
m = signal.sosfilt(hp(28), m, axis=1)
m = np.tanh(m * 1.1) / np.tanh(1.1)
m *= np.minimum(1, (m.shape[1] - np.arange(m.shape[1])) / (.8 * SR))      # fundido final de 0,8 s
m *= .9 / max(np.abs(m).max(), 1e-6)

tmp = os.path.join(tempfile.gettempdir(), "ganador.wav")
wavfile.write(tmp, SR, (m.T * 32767).astype(np.int16))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-i", tmp, "-codec:a", "libmp3lame", "-b:a", "160k", OUT], check=True)
os.remove(tmp)
print("ganador %.1f s, pico %.2f, rms %.3f, %d KB" % (N / SR, np.abs(m).max(), float(np.sqrt((m ** 2).mean())), os.path.getsize(OUT) // 1024))
