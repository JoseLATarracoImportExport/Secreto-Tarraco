"""Segmento inicial del intro: un asistente virtual (con traje y el logo de Tarraco) se presenta, habla y da paso al vídeo.
Genera intro/work/asistente.mp4 (vídeo + audio, 1920x1080, 30 fps). montar_intro.py lo une delante del vídeo del intro.
Voz: un archivo por frase en intro/voz_asistente/NN.mp3 (NN = 01, 02…, ver LINEAS). La duración de cada frase marca el ritmo; la boca sigue el volumen del audio.
Uso:  python intro/asistente.py                      render completo (usa intro/voz_asistente/)
      python intro/asistente.py --prueba DIR         lo mismo con voces de prueba de DIR (NN.wav/mp3)
      python intro/asistente.py --preview t1 t2 ...  guarda fotogramas sueltos en intro/work/asist_*.png"""
import os, sys, math, glob, subprocess, tempfile
import numpy as np
from scipy.io import wavfile
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops
import imageio_ffmpeg

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import presentador as PH      # si hay intro/presentador.webp|png|jpg se anima esa foto en vez del personaje dibujado
FOTO = PH.find_photo() is not None and "--dibujo" not in sys.argv
FF = imageio_ffmpeg.get_ffmpeg_exe()
W, H, FPS, SR = 1920, 1080, 30, 44100

# Lo que dice el asistente: (texto para grabar, antetítulo en pantalla, título en pantalla). Una grabación por línea: 01.mp3, 02.mp3…
LINEAS = [
    ("Hola a todos… sí, soy yo, Jordi. Tranquilos, ahora os lo explico.", "BUENAS NOCHES", "SOY JORDI"),
    ("Me daba mucha vergüenza hablar delante de tanta gente… así que me he convertido en una inteligencia artificial. Y esta noche seré vuestro guía.", "NADA DE HABLAR EN PÚBLICO", "AHORA SOY\nUNA IA"),
    ("Os explicaré cómo funciona todo: sacáis el móvil, escaneáis el código y votáis a vuestros favoritos.", "ES MUY FÁCIL", "ESCANEA\nY VOTA"),
    ("Habrá premios, risas, algún que otro nervio… y yo me encargaré de que todo salga perfecto.", "ESTA NOCHE HABRÁ", "PREMIOS\nRISAS Y NERVIOS"),
    ("Sin más dilación… ¡dentro vídeo!", "Y AHORA…", "¡DENTRO\nVÍDEO!"),
]
T0 = 1.5            # primera frase (tras materializarse el asistente)
GAP = 0.45          # pausa entre frases
GAP_LAST = 0.35     # pausa antes de "dentro vídeo"
TAIL = 1.1          # tras la última frase: destello y salida

ABYSS = np.array([19, 38, 58], np.float32); TEALD = np.array([40, 69, 89], np.float32)
TEAL = np.array([0, 137, 150], np.float32); GLOW = np.array([126, 211, 220], np.float32)

def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ramp(t, a, b): return clamp((t - a) / (b - a)) if b != a else float(t >= a)
def eo(u): return 1 - (1 - clamp(u)) ** 3

# ---------------------------------------------------------------- voz
def find_voice(n, dirs):
    for d in dirs:
        for ext in ("mp3", "wav", "m4a", "ogg"):
            p = os.path.join(d, "%02d.%s" % (n, ext))
            if os.path.exists(p): return p
    return None

def load_voice(path, tmp, n):
    w = os.path.join(tmp, "v%02d.wav" % n)
    subprocess.run([FF, "-y", "-loglevel", "error", "-i", path, "-ar", str(SR), "-ac", "1", w], check=True)
    _, x = wavfile.read(w); x = x.astype(np.float32) / 32768
    return x

def schedule(voices):
    """-> [(inicio_s, muestras)] por línea y duración total del segmento."""
    t = T0; out = []
    for i, x in enumerate(voices):
        out.append((t, x)); t += len(x) / SR + (GAP_LAST if i == len(voices) - 2 else GAP)
    end = out[-1][0] + len(out[-1][1]) / SR
    return out, end + TAIL

def mouth_curve(sched, total):
    """Apertura de boca 0..1 por fotograma, a partir del volumen de cada frase."""
    n = int(total * FPS) + 2; env = np.zeros(n, np.float32)
    for t0, x in sched:
        hop = SR // FPS; k = len(x) // hop
        rms = np.sqrt(np.convolve(x[: k * hop] ** 2, np.ones(hop) / hop, "valid")[::hop])[:k]
        ref = np.percentile(rms[rms > 0.01], 92) if (rms > 0.01).any() else 1
        v = np.clip((rms / max(ref, 1e-4)) ** 0.8 * 1.05, 0, 1)
        i0 = int(round(t0 * FPS)); env[i0:i0 + len(v)] = np.maximum(env[i0:i0 + len(v)], v[: max(0, n - i0)])
    sm = env.copy()
    for i in range(1, n): sm[i] = env[i] if env[i] > sm[i - 1] else sm[i - 1] * 0.55 + env[i] * 0.45   # sube rápido, baja suave
    return sm

# ---------------------------------------------------------------- dibujo del asistente
S = 2                                   # supersampling del personaje
SC_AV = 1.16                            # tamaño del personaje en pantalla
AW, AH = 800, 940                       # lienzo del personaje (px finales)
SKIN, SKIN_S = (238, 193, 158), (213, 160, 126)
HAIR, HAIR_H = (36, 29, 36), (74, 60, 70)
JACKET, JACKET_L, JACKET_D = (22, 49, 74), (36, 74, 104), (14, 33, 52)
SHIRT, TIE, TIE_D = (246, 249, 251), (0, 137, 150), (0, 98, 110)

def spline(pts, closed=True, n=10):
    L = len(pts); out = []
    for i in range(L if closed else L - 1):
        g = (lambda j: pts[j % L]) if closed else (lambda j: pts[max(0, min(L - 1, j))])
        p0, p1, p2, p3 = g(i - 1), g(i), g(i + 1), g(i + 2)
        for k in range(n):
            t = k / n; t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[c]) + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3) for c in (0, 1)))
    return out

def P(pts, dx=0, dy=0): return [((x + dx) * S, (y + dy) * S) for x, y in pts]

_logo = None
def logo_disc(px):
    global _logo
    if _logo is None:
        im = Image.open(os.path.join(ROOT, "public", "logo.jpg")).convert("RGB")
        cx, cy, r = 785, 805, 722
        im = im.crop((cx - r - 8, cy - r - 8, cx + r + 8, cy + r + 8)); m = Image.new("L", im.size, 0)
        ImageDraw.Draw(m).ellipse((8, 8, im.width - 8, im.height - 8), fill=255)
        im.putalpha(m); _logo = im
    return _logo.resize((px, px), Image.LANCZOS)

_fonts = {}
def font(kind, size):
    k = (kind, size)
    if k not in _fonts:
        _fonts[k] = ImageFont.truetype(os.path.join(ROOT, "public", "fonts", "GillSans-Light.otf" if kind == "L" else "GillSans-Regular.ttf"), size)
    return _fonts[k]

def body_layer(breath):
    """Chaqueta, camisa, corbata e insignias (sin cabeza)."""
    im = Image.new("RGBA", (AW * S, AH * S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    b = breath
    # tronco y hombros
    d.polygon(P(spline([(10, 940), (22, 800), (64, 722), (150, 676), (270, 646), (400, 640), (530, 646), (650, 676), (736, 722), (778, 800), (790, 940)], True, 12), 0, b), fill=JACKET)
    # cuello
    d.polygon(P(spline([(352, 560), (448, 560), (452, 650), (400, 690), (348, 650)], True, 8), 0, b * .4), fill=SKIN_S)
    # camisa en V
    d.polygon(P([(330, 640), (400, 622), (470, 640), (456, 700), (400, 836), (344, 700)], 0, b), fill=SHIRT)
    d.polygon(P([(344, 700), (400, 836), (456, 700), (440, 690), (400, 790), (360, 690)], 0, b), fill=(222, 232, 238))
    # cuellos de camisa
    d.polygon(P([(332, 636), (400, 668), (372, 700), (318, 672)], 0, b), fill=SHIRT)
    d.polygon(P([(468, 636), (400, 668), (428, 700), (482, 672)], 0, b), fill=SHIRT)
    # corbata
    d.polygon(P([(382, 676), (418, 676), (426, 700), (400, 712), (374, 700)], 0, b), fill=TIE_D)
    d.polygon(P(spline([(380, 706), (420, 706), (432, 800), (400, 880), (368, 800)], True, 8), 0, b), fill=TIE)
    d.polygon(P([(400, 706), (420, 706), (432, 800), (400, 880)], 0, b), fill=TIE_D)
    # solapas
    d.polygon(P(spline([(318, 650), (356, 700), (402, 840), (352, 900), (296, 768), (270, 690)], True, 8), 0, b), fill=JACKET_L)
    d.polygon(P(spline([(482, 650), (444, 700), (398, 840), (448, 900), (504, 768), (530, 690)], True, 8), 0, b), fill=JACKET_L)
    d.line(P([(318, 652), (356, 702), (402, 842)], 0, b), fill=(118, 204, 214), width=3 * S)     # filo de luz de la solapa
    d.line(P([(482, 652), (444, 702), (398, 842)], 0, b), fill=(118, 204, 214), width=3 * S)
    # sombras laterales de la chaqueta
    d.polygon(P([(10, 940), (22, 800), (64, 722), (110, 700), (90, 800), (96, 940)], 0, b), fill=JACKET_D)
    d.polygon(P([(790, 940), (778, 800), (736, 722), (690, 700), (710, 800), (704, 940)], 0, b), fill=JACKET_D)
    # bolsillo con pañuelo y tarjeta "asistente virtual"
    d.rounded_rectangle([x * S for x in (560, 800 + b, 664, 806 + b)], radius=4 * S, fill=JACKET_D)
    d.polygon(P([(572, 800), (590, 784), (610, 800)], 0, b), fill=(0, 160, 172))
    d.polygon(P([(598, 800), (620, 780), (640, 800)], 0, b), fill=SHIRT)
    card = [x * S for x in (170, 790 + b, 292, 846 + b)]
    d.rounded_rectangle(card, radius=7 * S, fill=SHIRT)
    d.rectangle([card[0], card[1], card[2], card[1] + 5 * S], fill=TIE)
    lg = logo_disc(30 * S); im.alpha_composite(lg, (int(180 * S), int((802 + b) * S)))
    d.text((int(216 * S), int((806 + b) * S)), "TARRACO", font=font("R", 13 * S), fill=(24, 52, 78))
    d.text((int(216 * S), int((824 + b) * S)), "asistente virtual", font=font("L", 11 * S), fill=(70, 98, 118))
    # pin con el logo en la solapa
    pin = logo_disc(58 * S); im.alpha_composite(pin, (int(470 * S), int((728 + b) * S)))
    return im

def head_layer(mouth, blink, brow, gx, gy, speak):
    im = Image.new("RGBA", (AW * S, AH * S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    cx = 400
    # orejas
    for sx in (-1, 1):
        d.ellipse([(cx + sx * 134 - 22) * S, 392 * S, (cx + sx * 134 + 22) * S, 466 * S], fill=SKIN_S)
    # cabeza: cráneo + mandíbula
    d.polygon(P(spline([(cx - 134, 380), (cx - 126, 300), (cx - 84, 232), (cx, 214), (cx + 84, 232), (cx + 126, 300), (cx + 134, 380),
                        (cx + 118, 460), (cx + 72, 528), (cx, 556), (cx - 72, 528), (cx - 118, 460)], True, 12)), fill=SKIN)
    # sombra suave de un lado de la cara
    sh = Image.new("RGBA", im.size, (0, 0, 0, 0)); sd = ImageDraw.Draw(sh)
    sd.polygon(P(spline([(cx + 134, 380), (cx + 118, 460), (cx + 72, 528), (cx, 556), (cx + 40, 520), (cx + 96, 450), (cx + 112, 380)], True, 10)), fill=(180, 120, 96, 90))
    im.alpha_composite(sh.filter(ImageFilter.GaussianBlur(6 * S)))
    d = ImageDraw.Draw(im)
    # pelo
    d.polygon(P(spline([(cx - 142, 392), (cx - 146, 310), (cx - 112, 232), (cx - 40, 188), (cx + 50, 182), (cx + 120, 214), (cx + 150, 290), (cx + 142, 392),
                        (cx + 126, 330), (cx + 96, 282), (cx + 30, 262), (cx - 40, 270), (cx - 100, 300), (cx - 126, 340)], True, 12)), fill=HAIR)
    d.polygon(P(spline([(cx - 70, 222), (cx - 10, 196), (cx + 70, 200), (cx + 110, 232), (cx + 40, 222), (cx - 20, 232)], True, 10)), fill=HAIR_H)
    # cejas
    by = 352 - 9 * brow
    for sx in (-1, 1):
        d.line(P(spline([(cx + sx * 80, by + 8 - 3 * brow * (sx > 0)), (cx + sx * 52, by - 4), (cx + sx * 22, by + 3)], False, 8)), fill=HAIR, width=9 * S, joint="curve")
    # ojos
    for sx in (-1, 1):
        ex, ey = cx + sx * 52, 396
        h = max(1.5, 17 * (1 - blink))
        d.ellipse([(ex - 27) * S, (ey - h) * S, (ex + 27) * S, (ey + h) * S], fill=(250, 250, 250))
        if blink < .85:
            ix, iy = ex + gx * 7, ey + gy * 4
            d.ellipse([(ix - 12) * S, (iy - min(12, h)) * S, (ix + 12) * S, (iy + min(12, h)) * S], fill=(46, 96, 112))
            d.ellipse([(ix - 6) * S, (iy - min(6, h)) * S, (ix + 6) * S, (iy + min(6, h)) * S], fill=(14, 24, 32))
            d.ellipse([(ix + 2) * S, (iy - min(9, h)) * S, (ix + 8) * S, (iy - min(3, h)) * S], fill=(255, 255, 255))
        d.arc([(ex - 28) * S, (ey - 19) * S, (ex + 28) * S, (ey + 17) * S], 200, 340, fill=(120, 80, 70), width=3 * S)
    # nariz
    d.polygon(P(spline([(cx - 4, 400), (cx - 16, 450), (cx - 6, 462), (cx + 14, 460), (cx + 18, 450), (cx + 6, 404)], True, 6)), fill=SKIN_S)
    d.ellipse([(cx - 16) * S, 452 * S, (cx + 16) * S, 466 * S], fill=SKIN_S)
    # mejillas
    cheek = Image.new("RGBA", im.size, (0, 0, 0, 0)); cd = ImageDraw.Draw(cheek)
    for sx in (-1, 1): cd.ellipse([(cx + sx * 84 - 28) * S, 440 * S, (cx + sx * 84 + 28) * S, 476 * S], fill=(228, 120, 110, 70))
    im.alpha_composite(cheek.filter(ImageFilter.GaussianBlur(9 * S))); d = ImageDraw.Draw(im)
    # boca (apertura 0..1)
    my = 504; wdt = 40 - 8 * mouth
    if mouth < .08:
        d.line(P(spline([(cx - wdt, my - 2), (cx, my + 7), (cx + wdt, my - 2)], False, 10)), fill=(172, 84, 84), width=6 * S, joint="curve")
    else:
        hh = 4 + 25 * mouth
        d.polygon(P(spline([(cx - wdt, my), (cx - wdt * .55, my - 8), (cx, my - 10), (cx + wdt * .55, my - 8), (cx + wdt, my),
                            (cx + wdt * .62, my + hh * .9), (cx, my + hh + 4), (cx - wdt * .62, my + hh * .9)], True, 8)), fill=(168, 82, 84))
        ins = [(cx - wdt * .8, my + 1), (cx, my - 4), (cx + wdt * .8, my + 1), (cx + wdt * .5, my + hh * .8), (cx, my + hh), (cx - wdt * .5, my + hh * .8)]
        d.polygon(P(spline(ins, True, 8)), fill=(58, 22, 30))
        if mouth > .2: d.polygon(P(spline([(cx - wdt * .7, my + 1), (cx, my - 3), (cx + wdt * .7, my + 1), (cx + wdt * .6, my + 8 + 3 * mouth), (cx, my + 9 + 3 * mouth), (cx - wdt * .6, my + 8 + 3 * mouth)], True, 6)), fill=(248, 248, 250))
        if mouth > .35: d.ellipse([(cx - wdt * .45) * S, (my + hh * .55) * S, (cx + wdt * .45) * S, (my + hh * .95) * S], fill=(196, 96, 104))
    # barbilla / sombra bajo el labio
    return im

def avatar(t, mouth, speaking):
    if FOTO: return PH.avatar(t, mouth, speaking)
    breath = 2.2 * math.sin(t * 1.7)
    body = body_layer(breath)
    blink_phase = (t % 3.4)
    blink = 0.0
    if blink_phase < 0.17: blink = 1 - abs(blink_phase / 0.085 - 1)
    brow = clamp(0.25 + 0.9 * mouth ** 2 * speaking + 0.2 * math.sin(t * 0.9))
    gx, gy = 0.4 * math.sin(t * 0.6), 0.3 * math.sin(t * 0.8 + 1)
    head = head_layer(mouth, blink, brow, gx, gy, speaking)
    # la cabeza pivota sobre el cuello: inclinación suave y asentimiento con la voz
    ang = 1.8 * math.sin(t * 0.55) + 2.6 * mouth * math.sin(t * 5.0) * speaking
    dy = 46 + 3 * mouth * speaking + 0.8 * breath      # dy>0 baja la cabeza (46 = apoyada en el cuello; el resto, asentimiento y respiración)
    head = head.rotate(ang, resample=Image.BICUBIC, center=(400 * S, 640 * S)).transform(head.size, Image.AFFINE, (1, 0, 0, 0, 1, -dy * S))
    out = body.copy(); out.alpha_composite(head)
    out = out.resize((int(AW * SC_AV), int(AH * SC_AV)), Image.LANCZOS)
    a = np.asarray(out, np.float32); xs = np.arange(out.width, dtype=np.float32)
    a[..., 3] *= np.clip(np.minimum(xs, out.width - 1 - xs) / 110, 0, 1)[None, :]      # bordes laterales difuminados: el busto se funde con el fondo
    return Image.fromarray(a.astype(np.uint8), "RGBA")

# ---------------------------------------------------------------- escena
_static = {}
def background():
    if "bg" in _static: return _static["bg"]
    y = np.linspace(0, 1, H, dtype=np.float32)[:, None, None]
    bg = ABYSS * (1 - y) * 0.9 + TEALD * y * 0.8
    bg = np.broadcast_to(bg, (H, W, 3)).copy()
    xx, yy = np.meshgrid(np.linspace(-1, 1, W, dtype=np.float32), np.linspace(-1, 1, H, dtype=np.float32))
    g1 = np.exp(-(((xx + .42) * 1.1) ** 2 + ((yy - .1) * 1.5) ** 2) * 2.4)[..., None]      # foco tras el asistente
    bg += g1 * np.array([0, 96, 110], np.float32) * 0.9
    g2 = np.exp(-(((xx - .5) * 1.4) ** 2 + ((yy + .2) * 1.6) ** 2) * 3.0)[..., None]
    bg += g2 * np.array([18, 70, 84], np.float32) * 0.6
    # haces de luz
    beams = Image.new("L", (W, H), 0); bd = ImageDraw.Draw(beams)
    for x0, x1, a in ((700, 1180, 70), (260, 640, 55)):
        bd.polygon([(x0, -20), (x1, -20), (x1 + 520, H), (x0 - 140, H)], fill=a)
    beams = np.asarray(beams.filter(ImageFilter.GaussianBlur(34)), np.float32)[..., None] / 255
    bg += beams * GLOW * 0.30
    vig = 1 - 0.55 * (xx ** 2 * 0.55 + yy ** 2 * 0.9)[..., None]
    _static["bg"] = (np.clip(bg * np.clip(vig, 0.25, 1), 0, 255)).astype(np.float32)
    rng = np.random.RandomState(7)
    _static["parts"] = np.stack([rng.rand(70) * W, rng.rand(70) * H, 0.6 + rng.rand(70) * 1.8, 6 + rng.rand(70) * 18, rng.rand(70) * 6.28], 1)
    _static["grain"] = [rng.randn(H // 2, W // 2).astype(np.float32) * 2.2 for _ in range(3)]
    return _static["bg"]

def text_layer(kicker, title):
    """Texto de pantalla con brillo; devuelve imagen RGBA 1000x520."""
    im = Image.new("RGBA", (1000, 520), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    def tracked(y, s, f, track, fill, x=10):
        for c in s:
            d.text((x, y), c, font=f, fill=fill, anchor="ls"); x += f.getlength(c) + track
        return x
    tracked(86, kicker, font("R", 34), 9, (126, 211, 220, 255))
    d.line([(10, 112), (140, 112)], fill=(0, 160, 172, 255), width=3)
    y = 232
    for ln in title.split("\n"):
        tracked(y, ln, font("L", 118), 5, (255, 255, 255, 255)); y += 134
    glow = im.filter(ImageFilter.GaussianBlur(12)); out = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ga = np.asarray(glow, np.float32); ga[..., 3] *= 0.85; ga[..., :3] = np.array([60, 190, 205])
    out = Image.alpha_composite(Image.fromarray(ga.astype(np.uint8), "RGBA"), im)
    return out

def build(voices_paths, tmpdir):
    voices = [load_voice(p, tmpdir, i + 1) for i, p in enumerate(voices_paths)]
    sched, total = schedule(voices)
    return voices, sched, total

class Scene:
    def __init__(self, sched, total, mouth):
        self.sched, self.total, self.mouth = sched, total, mouth
        self.texts = [text_layer(k, t) for _, k, t in LINEAS]
        self.starts = [s for s, _ in sched]; self.ends = [s + len(x) / SR for s, x in sched]
        background()

    def speaking(self, t): return 1.0 if any(a - 0.05 <= t <= b + 0.1 for a, b in zip(self.starts, self.ends)) else 0.0

    def frame(self, t):
        arr = background().copy()
        # partículas
        for x, y0, r, sp, ph in _static["parts"]:
            yy = (y0 - t * sp) % H; xx = x + 14 * math.sin(t * .5 + ph); a = 0.35 + 0.35 * math.sin(t * 1.3 + ph)
            x0, y1 = int(xx), int(yy)
            if 2 <= x0 < W - 2 and 2 <= y1 < H - 2: arr[y1 - 1:y1 + 2, x0 - 1:x0 + 2] += 255 * a * 0.5 * r / 2
        # asistente: se materializa con un barrido de luz
        mi = min(int(t * FPS), len(self.mouth) - 1)
        av = avatar(t, float(self.mouth[mi]), self.speaking(t))
        sweep = ramp(t, 0.15, 1.35); appear = eo(sweep)
        aw_, ah_ = av.size; ax, ay = (50 if FOTO else 150), H - ah_ + (60 if FOTO else 110) + (1 - appear) * 40
        a = np.asarray(av, np.float32); alpha = a[..., 3:4] / 255
        rows = np.arange(ah_)[:, None, None]; edge = (ah_ * (1 - sweep * 1.08))              # el barrido sube de abajo arriba
        vis = np.clip((rows - edge) / 26, 0, 1)
        scan = 1 - 0.07 * (np.arange(ah_)[:, None, None] % 4 < 2) * (1 - 0.6 * ramp(t, 1.4, 2.4))   # líneas de holograma que se suavizan
        if FOTO: scan = np.ones_like(scan)                                                                # la foto no lleva líneas de holograma
        flick = 1 + 0.015 * math.sin(t * 31)
        # halo de luz alrededor del personaje
        halo = np.asarray(Image.fromarray((alpha[..., 0] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(22)), np.float32)[..., None] / 255
        y0, x0 = int(ay), int(ax); ys, xs = max(0, y0), x0
        reg = arr[ys:y0 + ah_, xs:xs + aw_]; k0 = ys - y0
        sl = slice(k0, k0 + reg.shape[0])
        reg += halo[sl] * vis[sl] * np.array([0, 150, 170], np.float32) * 0.55
        col = a[sl, :, :3] * scan[sl] * flick * (1 - 0.14 * (1 - vis[sl]))
        mix = alpha[sl] * vis[sl]
        reg[:] = reg * (1 - mix) + col * mix
        reg += mix * (1 - sweep) * 60 * np.array([0.2, 0.8, 1.0], np.float32)            # brillo del barrido
        # línea de barrido
        if 0.15 < t < 1.4:
            ly = int(ay + edge)
            if 0 <= ly < H - 3: arr[ly:ly + 3, ax:ax + aw_] += np.array([150, 240, 255], np.float32) * 0.8 * (1 - sweep)
        # texto de pantalla
        for i, (s, e) in enumerate(zip(self.starts, self.ends)):
            nxt = self.starts[i + 1] if i + 1 < len(self.starts) else self.total
            ta = ramp(t, s - 0.05, s + 0.45) * (1 - ramp(t, nxt - 0.35, nxt - 0.05))
            if i == len(self.starts) - 1: ta = ramp(t, s - 0.05, s + 0.45) * (1 - ramp(t, self.total - 0.45, self.total - 0.1))
            if ta <= 0.01: continue
            tl = np.asarray(self.texts[i], np.float32); ox = 900 + int((1 - eo(ramp(t, s - 0.05, s + 0.6))) * 70)
            h0, w0 = tl.shape[:2]; oy = 300; w0 = min(w0, W - ox); tl = tl[:, :w0]
            reg = arr[oy:oy + h0, ox:ox + w0]; al = tl[..., 3:4] / 255 * ta
            reg[:] = reg * (1 - al) + tl[..., :3] * al
        # logo flotante que crece al final (preludio del vídeo)
        # destello y salida
        te = self.total - 1.0
        flash = 0.0
        if t > self.starts[-1] + (self.ends[-1] - self.starts[-1]) * .72: flash = max(flash, 0.9 * math.exp(-max(0, t - (self.ends[-1] - 0.05)) * 5.5)) * ramp(t, self.starts[-1] + (self.ends[-1] - self.starts[-1]) * .72, self.ends[-1] - 0.05)
        arr += 255 * flash
        arr *= ramp(t, 0, 0.4) * (1 - ramp(t, self.total - 0.45, self.total))
        g = _static["grain"][int(t * FPS) % 3]; g = np.kron(g, np.ones((2, 2), np.float32))
        arr += g[..., None]
        return np.clip(arr, 0, 255).astype(np.uint8)

def _job(i):
    return SC.frame(i / FPS).tobytes()
SC = None

def init(sched, total, mouth):
    global SC
    SC = Scene(sched, total, mouth)

def pool_init(sched, total, mouth): init(sched, total, mouth)

def gather_voices(dirs):
    paths = []
    for i in range(len(LINEAS)):
        p = find_voice(i + 1, dirs)
        if not p: return None, i + 1
        paths.append(p)
    return paths, None

def audio_mix(sched, total, out_wav):
    n = int(total * SR) + SR
    mix = np.zeros(n, np.float32)
    amb = os.path.join(ROOT, "public", "sfx", "ambiente.mp3")
    tmp = tempfile.mkdtemp(); w = os.path.join(tmp, "amb.wav")
    subprocess.run([FF, "-y", "-loglevel", "error", "-i", amb, "-ar", str(SR), "-ac", "1", w], check=True)
    _, m = wavfile.read(w); m = m.astype(np.float32) / 32768
    m = m[: n]; m = np.pad(m, (0, n - len(m)))
    env = np.minimum(np.arange(n) / (SR * 1.2), 1) * np.minimum((total * SR - np.arange(n)).clip(0) / (SR * 0.6), 1)
    duck = np.ones(n, np.float32)
    voz = np.zeros(n, np.float32)
    for t0, x in sched:
        a = int(t0 * SR); voz[a:a + len(x)] += x[: n - a]; duck[max(0, a - int(.15 * SR)): a + len(x) + int(.3 * SR)] = 0.35
    k = int(.2 * SR); duck = np.convolve(duck, np.ones(k) / k, mode="same")
    voz *= 0.9 / max(np.abs(voz).max(), 1e-6)
    sfx = np.zeros(n, np.float32)
    for name, at, vol in (("open", 0.2, 0.7), ("lock", sched[-1][0] + len(sched[-1][1]) / SR - 0.05, 0.9)):
        p = os.path.join(ROOT, "public", "sfx", name + ".mp3")
        if os.path.exists(p):
            wv = os.path.join(tmp, name + ".wav"); subprocess.run([FF, "-y", "-loglevel", "error", "-i", p, "-ar", str(SR), "-ac", "1", wv], check=True)
            _, s = wavfile.read(wv); s = s.astype(np.float32) / 32768; a = int(at * SR); sfx[a:a + len(s)] += s[: n - a] * vol
    mix = m * env * duck * 0.5 + voz * 0.95 + sfx * 0.6
    mix /= max(1.0, np.abs(mix).max() / 0.95)
    st = np.stack([mix, mix], 1)
    wavfile.write(out_wav, SR, (st * 32767).astype(np.int16))

if __name__ == "__main__":
    os.makedirs(os.path.join(HERE, "work"), exist_ok=True)
    args = sys.argv[1:]
    dirs = [os.path.join(HERE, "voz_asistente")]
    if "--prueba" in args: dirs.insert(0, args[args.index("--prueba") + 1])
    with open(os.path.join(HERE, "guion_asistente.txt"), "w", encoding="utf-8") as f:
        f.write("Voz del asistente del intro: una frase por archivo, 01.mp3, 02.mp3… en intro/voz_asistente/\n\n")
        for i, (t, k, ti) in enumerate(LINEAS): f.write("%02d\n%s\n\n" % (i + 1, t))
    paths, falta = gather_voices(dirs)
    if paths is None: print("Falta la voz %02d (intro/voz_asistente/%02d.mp3). Frases en intro/guion_asistente.txt" % (falta, falta)); sys.exit(1)
    tmp = tempfile.mkdtemp(); voices, sched, total = build(paths, tmp); mouth = mouth_curve(sched, total)
    for i, (s, x) in enumerate(sched): print("voz %02d: %.1f s -> %.1f s" % (i + 1, s, s + len(x) / SR))
    print("duración del segmento: %.1f s" % total)
    if "--preview" in args:
        init(sched, total, mouth)
        for a in args[args.index("--preview") + 1:]:
            Image.fromarray(SC.frame(float(a))).save(os.path.join(HERE, "work", "asist_%s.png" % a)); print("prev", a)
        sys.exit()
    from multiprocessing import Pool
    vid = os.path.join(HERE, "work", "asistente_mudo.mp4"); n = int(total * FPS)
    ff = subprocess.Popen([FF, "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-",
                           "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", vid], stdin=subprocess.PIPE)
    with Pool(max(1, (os.cpu_count() or 2) - 1), initializer=pool_init, initargs=(sched, total, mouth)) as p:
        for k, b in enumerate(p.imap(_job, range(n), chunksize=3)):
            ff.stdin.write(b)
            if k % 150 == 0: print("frame %d/%d" % (k, n), flush=True)
    ff.stdin.close(); ff.wait()
    wav = os.path.join(tmp, "asist.wav"); audio_mix(sched, total, wav)
    out = os.path.join(HERE, "work", "asistente.mp4")
    subprocess.run([FF, "-y", "-loglevel", "error", "-i", vid, "-i", wav, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "44100", "-shortest", out], check=True)
    print("ok", out)
