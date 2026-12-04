"""Une vídeo + música/efectos (+ voz en off si hay) -> intro/out/tarraco_awards_intro.mp4
Voz: un archivo por frase en intro/voz/ llamado NN.mp3 (o .wav/.m4a), con NN = número de frase de guion_voz.txt.
Cada frase se coloca en su instante del guion y la música baja mientras habla. Sin voz, sale solo música y efectos."""
import os, sys, glob, subprocess, tempfile
import numpy as np
from scipy.io import wavfile
import imageio_ffmpeg

sys.path.insert(0, os.path.dirname(__file__))
from guion import *

HERE = os.path.dirname(os.path.abspath(__file__))
FF = imageio_ffmpeg.get_ffmpeg_exe()
os.makedirs(os.path.join(HERE, "out"), exist_ok=True); os.makedirs(os.path.join(HERE, "voz"), exist_ok=True)

with open(os.path.join(HERE, "guion_voz.txt"), "w", encoding="utf-8") as f:
    f.write("Una frase por archivo de voz. Nombra cada audio con su número: 01.mp3, 02.mp3... y déjalos en intro/voz/\n"
            "Entre paréntesis, el segundo del vídeo en que empieza (la frase debe durar menos que hasta la siguiente).\n\n")
    for i, (n, t, s) in enumerate(VOZ):
        nxt = VOZ[i + 1][1] if i + 1 < len(VOZ) else DUR
        f.write("%02d  (%.1f s, hueco de %.1f s)\n%s\n\n" % (n, t, nxt - t, s))

mus = os.path.join(HERE, "work", "musica.wav")
sr, m = wavfile.read(mus); m = m.astype(np.float32) / 32768
voz = np.zeros(len(m), np.float32); duck = np.ones(len(m), np.float32)
tmp = tempfile.mkdtemp()
for i, (n, t0, s) in enumerate(VOZ):
    fs = [p for p in glob.glob(os.path.join(HERE, "voz", "%02d.*" % n)) if p.lower().endswith((".mp3", ".wav", ".m4a", ".ogg", ".flac"))]
    if not fs: continue
    w = os.path.join(tmp, "%02d.wav" % n)
    subprocess.run([FF, "-y", "-loglevel", "error", "-i", fs[0], "-ar", str(SR), "-ac", "1", w], check=True)
    _, x = wavfile.read(w); x = x.astype(np.float32) / 32768
    a = int(t0 * SR); x = x[: max(0, len(voz) - a)]; voz[a:a + len(x)] += x
    nxt = VOZ[i + 1][1] if i + 1 < len(VOZ) else DUR
    flag = "  ¡se pisa con la siguiente! acórtala o acelérala" if t0 + len(x) / SR > nxt + 0.05 else ""
    print("voz %02d: %.1f s -> %.1f s%s" % (n, t0, t0 + len(x) / SR, flag))
    duck[max(0, a - int(.2 * SR)): a + len(x) + int(.35 * SR)] = 0.45

if np.abs(voz).max() > 0:
    k = int(.18 * SR); duck = np.convolve(duck, np.ones(k) / k, mode="same")
    voz *= 0.9 / max(np.abs(voz).max(), 1e-6)
    mix = m * duck[:, None] + voz[:, None] * 0.95
    mix /= max(1.0, np.abs(mix).max() / 0.95)
else:
    print("(sin archivos de voz: solo música y efectos)")
    mix = m
wavfile.write(os.path.join(tmp, "mix.wav"), SR, (mix * 32767).astype(np.int16))
out = os.path.join(HERE, "out", "tarraco_awards_intro.mp4")
subprocess.run([FF, "-y", "-loglevel", "error", "-i", os.path.join(HERE, "work", "video.mp4"), "-i", os.path.join(tmp, "mix.wav"),
                "-c:v", "libx264", "-crf", "21", "-preset", "medium", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "192k", "-shortest", out], check=True)
print("ok", out)
