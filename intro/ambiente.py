"""Música de fondo de la gala (pantalla grande) -> public/sfx/ambiente.mp3. Bucle sin cortes, chill, misma armonía que la intro (Am-F-C-G).
Sintetizada con numpy/scipy. Uso: python intro/ambiente.py   (necesita imageio-ffmpeg para pasar a mp3)"""
import os, subprocess, tempfile
import numpy as np
from scipy import signal
from scipy.io import wavfile
import imageio_ffmpeg

SR = 44100
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "sfx", "ambiente.mp3")
rng = np.random.default_rng(7)
PI2 = 2 * np.pi
BPM = 84; BEAT = 60 / BPM; BAR = 4 * BEAT
CYCLES = 4                                  # 4 vueltas de 4 acordes x 2 compases = ~91 s
CH = {"Am": [45, 52, 57, 60, 64], "F": [41, 48, 53, 57, 60], "C": [48, 55, 60, 64, 67], "G": [43, 50, 55, 59, 62]}
PROG = ["Am", "F", "C", "G"]
L = CYCLES * len(PROG) * 2 * BAR; N = int(L * SR)

def tt(n): return np.arange(n) / SR
def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def lp(f, o=2): return signal.butter(o, min(f, SR * 0.45), "low", fs=SR, output="sos")
def hp(f, o=2): return signal.butter(o, f, "high", fs=SR, output="sos")
def bp(a, b, o=2): return signal.butter(o, [a, min(b, SR * 0.45)], "band", fs=SR, output="sos")

bus = np.zeros((2, N))
def add(x, t0, g=1.0, pan=0.0):
    """Suma circular: lo que se sale por el final entra por el principio, así el bucle no se nota."""
    i = int(t0 * SR) % N; a = (pan + 1) * np.pi / 4
    n = len(x); idx = (i + np.arange(n)) % N
    bus[0, idx] += x * g * np.cos(a); bus[1, idx] += x * g * np.sin(a)

def pad(f, dur, g_att=1.6, g_rel=2.2):
    n = int((dur + g_rel) * SR); t = tt(n)
    s = sum(signal.sawtooth(PI2 * f * 2 ** (d / 1200) * t + rng.uniform(0, 6)) for d in (-11, 0, 11)) / 3
    s = signal.sosfilt(lp(720, 2), s)
    env = np.clip(t / g_att, 0, 1) ** 1.5 * np.clip((dur + g_rel - t) / g_rel, 0, 1) ** 1.5
    return s * env

def pluck(f, dur=.7):
    n = int(dur * SR); t = tt(n)
    x = 0.6 * signal.sawtooth(PI2 * f * t) + 0.4 * signal.sawtooth(PI2 * f * 1.005 * t)
    return signal.sosfilt(lp(2200, 2), x) * np.exp(-t * 7) * (1 - np.exp(-t * 900))

def bell(f, dur=2.4):
    t = tt(int(dur * SR)); x = 0
    for r, a, d in ((1, 1, 1.8), (2.0, .4, 2.8), (2.76, .22, 4), (4.07, .1, 6)):
        x = x + a * np.sin(PI2 * f * r * t) * np.exp(-t * d)
    return x * (1 - np.exp(-t * 800))

def kick():
    t = tt(int(.5 * SR)); f = 46 + 70 * np.exp(-t * 28)
    return np.sin(PI2 * np.cumsum(f) / SR) * np.exp(-t * 9) * (1 - np.exp(-t * 700))

def shaker():
    t = tt(int(.09 * SR)); return signal.sosfilt(bp(5500, 11000), rng.standard_normal(len(t))) * np.exp(-t * 55) * (1 - np.exp(-t * 900))

def rim():
    t = tt(int(.12 * SR)); return (signal.sosfilt(bp(1200, 3200), rng.standard_normal(len(t))) * .6 + np.sin(PI2 * 1700 * t) * .4) * np.exp(-t * 60)

K, SH, RM = kick(), shaker(), rim()
for cyc in range(CYCLES):
    for ci, c in enumerate(PROG):
        t0 = (cyc * 4 + ci) * 2 * BAR; notes = CH[c]
        # colchón de acordes + subgrave
        for j, m in enumerate(notes):
            add(pad(mtof(m), 2 * BAR), t0, .05, (-.6, .6, -.3, .3, 0)[j % 5])
        ts = tt(int((2 * BAR + 1) * SR)); add(np.sin(PI2 * mtof(notes[0]) * ts) * np.clip(ts / .8, 0, 1) * np.clip((2 * BAR + 1 - ts), 0, 1), t0, .18, 0)
        # arpegio suave (corcheas), más vivo a partir de la 2ª vuelta
        tones = [m + 12 for m in notes[1:]]
        pat = [0, 2, 1, 3, 2, 1, 3, 1]
        for k in range(16):
            if cyc == 0 and k % 2: continue
            m = tones[pat[k % 8] % 4]
            add(pluck(mtof(m)), t0 + k * BEAT / 2, (.075 if k % 4 == 0 else .05) * (.8 if cyc == 0 else 1), np.sin(k * .9 + ci) * .55)
        # percusión muy baja desde la 2ª vuelta
        if cyc >= 1:
            for b in range(8):
                tb = t0 + b * BEAT
                if b % 4 == 0 or b % 4 == 2: add(K, tb, .22, 0)
                add(SH, tb + BEAT / 2, .1 if b % 2 else .07, .3)
                if b % 4 == 3 and cyc >= 2: add(RM, tb + BEAT * .5, .09, -.3)
        # melodía de campanitas escasa (pentatónica de la menor)
        if cyc in (1, 3):
            mel = {"Am": (81, 84), "F": (79, 81), "C": (84, 88), "G": (83, 79)}[c]
            add(bell(mtof(mel[0])), t0 + BEAT * 2, .09, -.3)
            add(bell(mtof(mel[1])), t0 + BEAT * 5, .07, .3)
            if cyc == 3: add(bell(mtof(mel[0] + 12), 2.0), t0 + BEAT * 6.5, .045, .1)

# retardo ping-pong (corchea con puntillo) sobre los plucks, circular
d = int(BEAT * .75 * SR)
src = bus.copy()
for r in (1, 2):
    bus[0] += np.roll(src[1], d * r) * .32 ** r; bus[1] += np.roll(src[0], d * r) * .32 ** r

# reverb larga circular
rev = 3.2; n = int(rev * SR); t = tt(n)
ir = rng.standard_normal((2, n)) * np.exp(-t * (4.6 / rev))
for c in range(2): ir[c] = signal.sosfilt(lp(4500), ir[c])
ir[:, :int(.02 * SR)] *= np.linspace(0, 1, int(.02 * SR)); ir /= np.sqrt((ir ** 2).sum(axis=1, keepdims=True))
wet = np.zeros_like(bus)
for c in range(2):
    full = signal.fftconvolve(np.tile(bus[c], 2), ir[c])   # dos vueltas: la cola de la 1ª rellena el principio de la 2ª
    wet[c] = full[N:2 * N]
m = bus + wet * .42
m = signal.sosfilt(hp(30), np.tile(m, (1, 2)), axis=1)[:, N:]   # filtro ya estabilizado
m = np.tanh(m * 1.2) / np.tanh(1.2)
m *= 0.55 / max(np.abs(m).max(), 1e-6)                      # pico bajo: es ambiente, no protagonista

tmp = os.path.join(tempfile.gettempdir(), "ambiente.wav")
wavfile.write(tmp, SR, (m.T * 32767).astype(np.int16))
os.makedirs(os.path.dirname(OUT), exist_ok=True)
subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-i", tmp, "-codec:a", "libmp3lame", "-b:a", "128k", OUT], check=True)
os.remove(tmp)
print("ambiente %.1f s, pico %.2f, %d KB" % (N / SR, np.abs(m).max(), os.path.getsize(OUT) // 1024))
