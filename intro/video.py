"""Renderiza el vídeo del intro (sin audio) -> intro/work/video.mp4.
Uso:  python intro/video.py            render completo
      python intro/video.py --preview 5.0 12.3 ...   guarda fotogramas PNG sueltos en intro/work/prev_*.png
Si hay fotos en intro/fotos/ se usan de fondo en el montaje de premios."""
import os, sys, glob, math, subprocess
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageChops, ImageOps

sys.path.insert(0, os.path.dirname(__file__))
from guion import *

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
LW, LH = 480, 270
ABYSS = np.array([19, 38, 58], np.float32); TEALD = np.array([40, 69, 89], np.float32)
TEAL = np.array([0, 137, 150], np.float32); GLOW = np.array([126, 211, 220], np.float32)

NUM = {"El Daddy Yankee de la oficina": 1, "El imperio de los folios": 2, "La pasarela tiene nombre propio": 3, "Google tiene competencia": 4,
       "Optimismo nivel experto": 5, "Sobradez nivel experto": 6, "Madridismo sin fronteras": 7, "La dulce tentación": 8, "Doble vida Awards": 9,
       "Reloj sin cobertura": 10, "Marca registrada: edición sonora": 11, "El arcoíris tiene competencia": 12, "Bombero del Año": 13,
       "Jekyll y Mr. Hyde": 14, "Putu Crack": 15, "Una y nos vamos… Awards": 16}

# ---------- utilidades ----------
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def ramp(t, a, b): return clamp((t - a) / (b - a)) if b != a else float(t >= a)
def eo(u): return 1 - (1 - clamp(u)) ** 3
def eob(u):  # ease-out con rebote leve
    u = clamp(u); c = 1.70158; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2

_fonts = {}
def font(kind, size):
    k = (kind, size)
    if k not in _fonts:
        p = os.path.join(ROOT, "public", "fonts", "GillSans-Light.otf" if kind == "L" else "GillSans-Regular.ttf")
        _fonts[k] = ImageFont.truetype(p, size)
    return _fonts[k]

_tm = {}
def tmask(s, kind, size, track):
    k = (s, kind, size, track)
    if k not in _tm:
        f = font(kind, size); ws = [f.getlength(c) for c in s]
        w = int(sum(ws) + track * (len(s) - 1)) + 60; h = int(size * 1.4) + 24
        m = Image.new("L", (w, h), 0); d = ImageDraw.Draw(m); x = 30.0
        for c, wc in zip(s, ws):
            d.text((x, 12 + int(size * 1.0)), c, font=f, fill=255, anchor="ls"); x += wc + track
        _tm[k] = m
    return _tm[k]

def put(img, s, size, cx, cy, kind="L", track=0, alpha=1.0, scale=1.0, color=(255, 255, 255), metal=None):
    """Texto centrado. metal=posición 0..1 del brillo que lo recorre (None = color liso)."""
    if alpha <= 0.003: return
    m = tmask(s, kind, size, track)
    if abs(scale - 1) > 1e-3: m = m.resize((max(1, int(m.width * scale)), max(1, int(m.height * scale))), Image.BILINEAR)
    if alpha < 1: m = ImageChops.multiply(m, Image.new("L", m.size, int(255 * alpha)))
    w, h = m.size
    if metal is None:
        col = Image.new("RGB", m.size, color)
    else:
        top, bot = np.array([232, 247, 249], np.float32), np.array([112, 200, 212], np.float32)
        v = np.linspace(0, 1, h, dtype=np.float32)[:, None, None]
        base = top * (1 - v) + bot * v
        xs = np.linspace(0, 1, w, dtype=np.float32)[None, :, None]
        band = np.exp(-(((xs - metal) / 0.07) ** 2)) * 0.95
        arr = base * (1 - band) + 255 * band
        col = Image.fromarray(np.clip(np.broadcast_to(arr, (h, w, 3)), 0, 255).astype(np.uint8))
    img.paste(col, (int(cx - w / 2), int(cy - h / 2)), m)

def width_of(s, kind, size, track):
    f = font(kind, size); return sum(f.getlength(c) for c in s) + track * (len(s) - 1)

def wrap2(s, kind, size, track, maxw):
    if width_of(s, kind, size, track) <= maxw: return [s]
    sp = [i for i, c in enumerate(s) if c == " "]
    best = min(sp, key=lambda i: abs(i - len(s) / 2))
    return [s[:best], s[best + 1:]]

def star(d, cx, cy, r, a):
    q = r * 0.16
    d.polygon([(cx, cy - r), (cx + q, cy - q), (cx + r, cy), (cx + q, cy + q), (cx, cy + r), (cx - q, cy + q), (cx - r, cy), (cx - q, cy - q)], fill=(255, 255, 255, int(255 * a)))

def ring(d, cx, cy, r, w, a, col=(255, 255, 255)):
    if r > 1 and a > 0.01: d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=col + (int(255 * a),), width=max(1, int(w)))

# ---------- fondo (baja resolución, se amplía: luz suave y barata) ----------
_YY, _XX = np.mgrid[0:LH, 0:LW].astype(np.float32)
X = (_XX / LW - 0.5) * (16 / 9) * 2; Y = (_YY / LH - 0.5) * 2
_TH = np.arctan2(X - 0.0, Y + 1.25); _DIST = np.hypot(X, Y + 1.25)
_R2 = X ** 2 / 3 + Y ** 2

def bg(t, I, B, spd, seed, rays):
    w = np.exp(-_R2 * 0.9) * I
    col = (ABYSS * 0.55)[None, None, :] + (TEALD - ABYSS * 0.55)[None, None, :] * w[..., None]
    for k in range(2):
        cx = 1.0 * math.sin(0.31 * t * spd + seed * 1.7 + k * 2.4); cy = 0.5 * math.cos(0.23 * t * spd + k * 1.3 + seed)
        g = np.exp(-((X - cx) ** 2 + (Y - cy) ** 2) / 0.35)[..., None]
        col = col + (TEAL * 0.55 if k == 0 else GLOW * 0.18)[None, None, :] * g * I
    if B > 0.01:
        for k in range(2):
            a = 0.5 * math.sin(0.6 * t * spd + seed + k * 3.1)
            beam = np.exp(-(((_TH - a) / 0.075) ** 2)) * np.exp(-_DIST * 0.45)
            col = col + GLOW[None, None, :] * beam[..., None] * 0.55 * B
    if rays > 0.01:
        ang = np.arctan2(Y + 0.33, X); r = np.hypot(X, Y + 0.33)
        rr = (0.5 + 0.5 * np.cos(16 * (ang + 0.09 * t))) ** 7 * np.exp(-r * 0.75)
        col = col + GLOW[None, None, :] * rr[..., None] * 0.7 * rays
    return np.clip(col, 0, 255)

# ---------- recursos ----------
def _load_logo():
    im = Image.open(os.path.join(ROOT, "public", "logo.jpg")).convert("RGB")
    a = np.asarray(im).astype(np.float32); h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]; r = np.hypot(xx - 785, yy - 806)
    alpha = (np.clip((717 - r) / 2.0, 0, 1) * 255).astype(np.uint8)
    box = (785 - 722, 806 - 722, 785 + 722, 806 + 722)
    return im.crop(box).resize((900, 900), Image.LANCZOS), Image.fromarray(alpha).crop(box).resize((900, 900), Image.LANCZOS)
_LOGO = None
def logo(size):
    global _LOGO
    if _LOGO is None: _LOGO = _load_logo()
    return _LOGO[0].resize((size, size), Image.BILINEAR), _LOGO[1].resize((size, size), Image.BILINEAR)

_PHOTOS = None
def photos():
    global _PHOTOS
    if _PHOTOS is None:
        _PHOTOS = []
        for p in sorted(glob.glob(os.path.join(HERE, "fotos", "*"))):
            if p.lower().endswith((".jpg", ".jpeg", ".png", ".webp")):
                im = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
                im = ImageOps.fit(im, (2112, 1188), Image.LANCZOS)
                g = ImageOps.autocontrast(ImageOps.grayscale(im), cutoff=1)
                _PHOTOS.append(ImageOps.colorize(g, black=(6, 16, 28), mid=(10, 95, 112), white=(170, 228, 234)))
    return _PHOTOS

rng = np.random.default_rng(5)
DUST = [(rng.uniform(0, W), rng.uniform(0, H), rng.uniform(12, 45), rng.uniform(1.5, 4.2), rng.uniform(0, 6.3), rng.uniform(1, 3)) for _ in range(70)]
NODES = []
for i in range(38):
    a = i * 2.39996 + 0.4; rx = 560 + (i % 5) * 80; ry = 330 + (i % 4) * 55
    NODES.append((960 + rx * math.cos(a), 540 + ry * math.sin(a), 38.0 + i * 0.09))
CONF = []
for i in range(190):
    a = rng.uniform(-math.pi, math.pi); sp = rng.uniform(350, 1700)
    CONF.append((math.cos(a) * sp, math.sin(a) * sp * 0.8 - 500, rng.uniform(7, 16), rng.uniform(0, 6.3), rng.uniform(-9, 9),
                 [(255, 255, 255), (126, 211, 220), (0, 160, 175), (200, 240, 244)][i % 4]))
STARS = [(rng.uniform(250, 1670), rng.uniform(120, 960), rng.uniform(14, 34), rng.uniform(0, 6.3), rng.uniform(2, 4)) for _ in range(16)]

_vig = None; _grain = None
def post_arrays():
    global _vig, _grain
    if _vig is None:
        yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
        _vig = (1 - 0.6 * (((xx - W / 2) / (W / 2)) ** 2 * 0.55 + ((yy - H / 2) / (H / 2)) ** 2 * 0.55))[..., None]
        g = np.random.default_rng(3); _grain = [g.normal(0, 3.2, (H, W, 1)).astype(np.float32) for _ in range(4)]
    return _vig, _grain

KI = ([0, 3, 6.4, 10.4, 14, 27.5, 29.8, 36, 48, 50, 51.9, 52.1, 53.4, 53.5, 57, 62], [.10, .2, .65, .5, .75, .65, .5, .65, .85, .75, .7, .04, .04, 1.0, .8, .6])
KB = ([0, 4, 6.4, 10.4, 14, 29.8, 36, 48, 51.9, 52.1, 53.5, 62], [0, 0, .55, .6, .5, .35, .55, .8, .8, 0, 1.0, .6])
EV = eventos()

# ---------- escenas ----------
def card(t, fg, d):
    i = max(k for k, (ts, _) in enumerate(CARDS) if ts <= t)
    ts, name = CARDS[i]; te = CARDS[i + 1][0] if i + 1 < len(CARDS) else T_CARDS_END
    u = t - ts; dur = te - ts; en = min(0.3, dur * 0.55)
    e = eo(u / en); alpha = clamp(u / 0.08)
    cx = 960 + (1 - e) * -70; sc = 1 + 0.10 * (1 - e)
    n = NUM.get(name, i + 1)
    put(fg, "%02d" % n, 760, 1500, 560, "L", 0, 0.07 * alpha, 1)
    put(fg, "PREMIO %02d / %d" % (n, N_PREMIOS), 34, 960, 330, "R", 16, 0.8 * alpha)
    lines = wrap2(name, "L", 140, 0, 1600)
    ys = [540] if len(lines) == 1 else [465, 625]
    for ln, y in zip(lines, ys):
        put(fg, ln, 140, cx, y, "L", 0, alpha, sc, metal=-0.2 + 1.4 * (u / max(dur, 0.1)))
    for sx in (1, -1):
        d.line([(960 + sx * 250, 330), (960 + sx * (250 + 220 * e), 330)], fill=(126, 211, 220, int(160 * alpha)), width=2)
    for (x, y, sx, sy) in ((90, 80, 1, 1), (W - 90, 80, -1, 1), (90, H - 80, 1, -1), (W - 90, H - 80, -1, -1)):
        d.line([(x, y), (x + sx * 70, y)], fill=(255, 255, 255, int(150 * alpha)), width=3); d.line([(x, y), (x, y + sy * 70)], fill=(255, 255, 255, int(150 * alpha)), width=3)
    if u < en:  # franja diagonal de transición
        x = -400 + 2700 * e
        d.polygon([(x, 0), (x + 260, 0), (x - 140, H), (x - 400, H)], fill=(126, 211, 220, int(90 * (1 - e))))
    return i

def phone(t, pl):
    d = ImageDraw.Draw(pl, "RGBA")
    off = 900 * (1 - eo(ramp(t, T_PHONE, T_PHONE + 1.4))) + 8 * math.sin(t * 1.6)
    cx, cy = 960, 560 + off
    d.rounded_rectangle([cx - 230, cy - 450, cx + 230, cy + 450], 58, fill=(12, 24, 38, 255), outline=(126, 211, 220, 255), width=5)
    d.rounded_rectangle([cx - 207, cy - 427, cx + 207, cy + 427], 42, fill=(19, 38, 58, 255))
    d.rounded_rectangle([cx - 60, cy - 414, cx + 60, cy - 392], 11, fill=(6, 14, 24, 255))
    d.rectangle([cx - 207, cy - 330, cx + 207, cy - 250], fill=(40, 69, 89, 255))
    put(pl, "Tarraco Awards", 36, cx, cy - 365, "L", 4, 0.95)
    put(pl, "Reloj sin cobertura", 38, cx, cy - 290, "R", 0, 1)
    names = ["Amine", "Jordi", "Melchor"]
    vote = ramp(t, T_TAP, T_TAP + 0.25); done = ramp(t, 40.9, 41.3); a = 1 - done
    names = ["Amine", "Jordi", "Melchor"]
    o1 = Image.new("RGBA", pl.size, (0, 0, 0, 0)); d1 = ImageDraw.Draw(o1, "RGBA")
    if a > 0.02:
        for k in range(3):
            y = cy - 150 + k * 150
            d1.rounded_rectangle([cx - 175, y - 55, cx + 175, y + 55], 26, fill=(255, 255, 255, int(22 * a)), outline=(126, 211, 220, int(120 * a)), width=2)
            if k == 1 and vote > 0:
                d1.rounded_rectangle([cx - 175, y - 55, cx + 175, y + 55], 26, fill=(0, 137, 150, int(255 * vote * a)), outline=(126, 211, 220, int(255 * a)), width=3)
                d1.line([(cx + 105, y), (cx + 125, y + 20), (cx + 155, y - 22)], fill=(255, 255, 255, int(255 * vote * a)), width=7, joint="curve")
    if done > 0:
        rr = 120 * eob(done)
        d1.ellipse([cx - rr, cy - 90 - rr, cx + rr, cy - 90 + rr], fill=(0, 137, 150, 255), outline=(255, 255, 255, 255), width=4)
        d1.line([(cx - 55, cy - 90), (cx - 15, cy - 50), (cx + 60, cy - 135)], fill=(255, 255, 255, int(255 * done)), width=14, joint="curve")
    pl.alpha_composite(o1)
    if a > 0.02:
        for k, nm in enumerate(names): put(pl, nm, 40, cx, cy - 150 + k * 150, "R", 0, a)
    if done > 0: put(pl, "¡Voto enviado!", 50, cx, cy + 90, "L", 2, done)
    if 38.3 < t < 39.7:
        p = eo(ramp(t, 38.3, 39.0)); fx_ = cx + 250 + (cx + 60 - (cx + 250)) * p; fy = cy + 420 + (cy - (cy + 420)) * p
        r = 36 * (0.8 if 39.0 <= t < 39.15 else 1.0); fa = 1 - ramp(t, 39.4, 39.7)
        o2 = Image.new("RGBA", pl.size, (0, 0, 0, 0)); ImageDraw.Draw(o2, "RGBA").ellipse([fx_ - r, fy - r, fx_ + r, fy + r], fill=(255, 255, 255, int(120 * fa)), outline=(255, 255, 255, int(220 * fa)), width=3)
        pl.alpha_composite(o2)
    return cx, cy

def frame(t):
    I = float(np.interp(t, *KI)); B = float(np.interp(t, *KB)); spd = 1 + 2.2 * ramp(t, 48, 52)
    seed = 0.0; rays = 0.0; photo = None; flash = 0.0
    fg = Image.new("RGBA", (W, H), (0, 0, 0, 0)); ov = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(ov, "RGBA"); logo_px = None
    dust = 0.0 if 51.9 < t < T_TITLE else 0.55

    # S1 rendija de luz + saludo
    if t < T_FLASH_OPEN:
        L = 1500 * eo(ramp(t, 0.5, 3.0)); th = 3 + 26 * ramp(t, 4.4, 6.3) ** 2.5
        a = int(255 * clamp(t / 0.8))
        if L > 2: d.rounded_rectangle([960 - L / 2, 540 - th / 2, 960 + L / 2, 540 + th / 2], th / 2, fill=(235, 250, 252, a))
        put(fg, "BUENAS NOCHES", 54, 960, 440 - 14 * ramp(t, 3.2, 5), "L", 30, ramp(t, 3.2, 4.2) * (1 - ramp(t, 5.8, 6.3)))
    # S2 "esta noche..."
    if T_FLASH_OPEN <= t < 14.0:
        ex = 1 - ramp(t, 9.8, 10.2)
        u = ramp(t, 6.6, 7.4); put(fg, "ESTA NOCHE", 160, 960, 420, "L", 40 - 24 * eo(u), eo(u) * ex, 1, metal=ramp(t, 6.6, 9.5))
        u2 = ramp(t, 8.0, 8.8); put(fg, "NO ES UNA CENA CUALQUIERA", 60, 960, 585, "L", 18, eo(u2) * ex)
        if t >= T_JUSTICIA:
            u = t - T_JUSTICIA; e = eo(u / 0.28); ex2 = 1 - ramp(t, 13.5, 14.0)
            put(fg, "SE HACE", 190, 960, 400, "L", 12, clamp(u / 0.05) * ex2, 1 + 0.4 * (1 - e), metal=ramp(t, T_JUSTICIA, 13))
            put(fg, "JUSTICIA", 190, 960, 620, "L", 12, clamp((u - 0.1) / 0.05) * ex2, 1 + 0.4 * (1 - eo((u - 0.1) / 0.28)), metal=ramp(t, T_JUSTICIA + 0.2, 13.2))
            ll = 1100 * eo(ramp(t, T_JUSTICIA + 0.4, T_JUSTICIA + 1.0))
            d.line([(960 - ll / 2, 770), (960 + ll / 2, 770)], fill=(126, 211, 220, int(255 * ex2)), width=4)
    # S3 montaje de premios
    if 14.0 <= t < T_CARDS_END:
        i = card(t, fg, d); seed = i * 1.3 + 1; B = 0.6; I = 0.75
        ph = photos()
        if ph:
            ts = CARDS[i][0]; te = CARDS[i + 1][0] if i + 1 < len(CARDS) else T_CARDS_END
            s = 1 + 0.08 * ((t - ts) / max(te - ts, 0.1)); im = ph[i % len(ph)]
            cw, ch = 1920 / s * 1.1, 1080 / s * 1.1
            photo = im.crop((int((2112 - cw) / 2), int((1188 - ch) / 2), int((2112 + cw) / 2), int((1188 + ch) / 2))).resize((W, H), Image.BILINEAR)
    # S4 cifras
    if T_CARDS_END <= t < 36.6:
        ex = 1 - ramp(t, 35.9, 36.5)
        if t < T_DECIDIS + 2.2:
            u = clamp((t - T_COUNT0) / (T_COUNT1 - T_COUNT0)); n = int(N_PREMIOS * (1 - (1 - u) ** 2) + 1e-6) if t >= T_COUNT0 else 0
            tn = T_COUNT0 + (T_COUNT1 - T_COUNT0) * (1 - (1 - n / N_PREMIOS) ** 0.5)
            bump = 0.07 * math.exp(-(t - tn) * 12) if n > 0 else 0
            mv = eo(ramp(t, T_VEREDICTO, T_VEREDICTO + 0.9)); sc = (1 + bump) * (1 - 0.72 * mv); y = 500 - 330 * mv
            al = 1 - 0.55 * mv - ramp(t, T_JURADO - 0.2, T_JURADO + 0.2)
            put(fg, str(n), 620, 960, y, "L", 0, al, sc, metal=ramp(t, T_COUNT0, T_VEREDICTO))
            put(fg, "PREMIOS", 72, 960, 830, "L", 44, ramp(t, 28.0, 28.5) * (1 - ramp(t, T_VEREDICTO - 0.2, T_VEREDICTO + 0.1)))
        if T_VEREDICTO <= t < T_JURADO:
            u = t - T_VEREDICTO; e = eo(u / 0.28); ex1 = 1 - ramp(t, T_JURADO - 0.4, T_JURADO)
            put(fg, "UN SOLO", 150, 960, 520, "L", 14, clamp(u / 0.05) * ex1, 1 + 0.35 * (1 - e), metal=ramp(t, T_VEREDICTO, T_JURADO))
            put(fg, "VEREDICTO", 200, 960, 700, "L", 14, clamp((u - .1) / 0.05) * ex1, 1 + 0.35 * (1 - eo((u - .1) / .28)), metal=ramp(t, T_VEREDICTO + .2, T_JURADO))
        if T_JURADO <= t < T_DECIDIS:
            u = t - T_JURADO; ex1 = 1 - ramp(t, T_DECIDIS - 0.2, T_DECIDIS)
            put(fg, "HOY NO DECIDE", 100, 960, 400, "L", 22, eo(u / 0.5) * ex1)
            dim = 1 - 0.4 * ramp(t, 33.0, 33.3)
            put(fg, "NINGÚN JURADO", 150, 960, 580, "L", 14, eo(u / 0.5) * ex1 * dim, 1, metal=ramp(t, T_JURADO, T_DECIDIS))
            wj = width_of("NINGÚN JURADO", "L", 150, 14); sl = wj * eo(ramp(t, 33.0, 33.3))
            d.line([(960 - wj / 2, 566), (960 - wj / 2 + sl, 566)], fill=(255, 255, 255, int(255 * ex1)), width=9)
        if t >= T_DECIDIS:
            u = t - T_DECIDIS; e = eo(u / 0.28)
            put(fg, "DECIDÍS", 250, 960, 400, "L", 10, clamp(u / 0.05) * ex, 1 + 0.4 * (1 - e), metal=ramp(t, T_DECIDIS, 36))
            put(fg, "VOSOTROS", 250, 960, 680, "L", 10, clamp((u - .12) / 0.05) * ex, 1 + 0.4 * (1 - eo((u - .12) / .28)), metal=ramp(t, T_DECIDIS + .2, 36.2))
            for k in range(3):
                uu = (t - T_DECIDIS - k * 0.35) / 1.6
                if 0 < uu < 1: ring(d, 960, 540, 100 + 1400 * eo(uu), 6 * (1 - uu) + 1, 0.7 * (1 - uu))
    # S5 móvil + red de votos
    if 36.6 <= t < 49.6:
        ex = 1 - ramp(t, 47.4, 48.1)
        under = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(under, "RGBA")
        for (nx, ny, tn) in NODES:
            p = ramp(t, tn, tn + 0.7)
            if p <= 0: continue
            d.line([(nx, ny), (nx + (960 - nx) * p, ny + (540 - ny) * p)], fill=(126, 211, 220, int(60 * ex)), width=2)
            if p < 1: d.ellipse([nx + (960 - nx) * p - 6, ny + (540 - ny) * p - 6, nx + (960 - nx) * p + 6, ny + (540 - ny) * p + 6], fill=(255, 255, 255, int(255 * ex)))
            r = 7 + 4 * math.exp(-(t - tn - 0.7) * 4) if p >= 1 else 5
            d.ellipse([nx - r, ny - r, nx + r, ny + r], fill=(255, 255, 255, int(230 * ex)))
        for (tx, s, sz, x, y) in ((T_RISAS, "RISAS", 130, 390, 380), (T_NERVIOS, "NERVIOS", 130, 1535, 560), (T_SERIO, "DEMASIADO", 100, 400, 700), (T_SERIO + 0.05, "EN SERIO", 100, 400, 810)):
            u = t - tx
            if u >= 0: put(fg, s, sz, x, y, "L", 8, clamp(u / 0.05) * ex, 1 + 0.35 * (1 - eo(u / 0.25)), metal=ramp(t, tx, tx + 1.5))
        for tr in (T_TAP, 40.9):
            uu = (t - tr) / 1.4
            if 0 < uu < 1: ring(d, 960, 560, 150 + 800 * eo(uu), 5 * (1 - uu) + 1, 0.6 * (1 - uu))
        fg.alpha_composite(under); d = ImageDraw.Draw(ov, "RGBA")
        if t < 49.5:
            pl = Image.new("RGBA", (W, H), (0, 0, 0, 0)); phone(t, pl)
            z = 1.0
            if t >= T_PHONE_OUT:
                z = math.exp(2.1 * (t - T_PHONE_OUT) / 0.9 * 1.0)
            if z > 1.001:
                cw, ch = W / z, H / z; pl = pl.crop((int(960 - cw / 2), int(560 - ch / 2), int(960 + cw / 2), int(560 + ch / 2))).resize((W, H), Image.BILINEAR)
            fg.alpha_composite(pl)
        flash = max(flash, ramp(t, 48.5, 48.95) * (1 - ramp(t, 48.95, 49.7)))
    # S6 suspense
    if 49.3 <= t < T_TITLE:
        put(fg, "SEÑORAS Y SEÑORES", 64, 960, 540, "L", 30, ramp(t, T_SENORES, 50.2) * (1 - ramp(t, 51.2, 51.9)))
        if t >= T_DIP:
            u = ramp(t, T_DIP + 0.1, T_TITLE - 0.02); r = 2 + 26 * u ** 2.2
            for tb in (T_DIP + 0.45, T_DIP + 0.95, T_DIP + 1.28):
                if t >= tb: r += 9 * math.exp(-(t - tb) * 14)
            d.ellipse([960 - r, 540 - r, 960 + r, 540 + r], fill=(255, 255, 255, 255))
    # S7 título
    if t >= T_TITLE:
        u = t - T_TITLE; rays = 0.9 * eo(ramp(t, T_TITLE, T_TITLE + 1.5)) * (1 - 0.3 * ramp(t, 58, 61))
        for k, dl in enumerate((0, 0.18)):
            uu = (u - dl) / 1.6
            if 0 < uu < 1: ring(d, 960, 360, 1900 * eo(uu), 14 * (1 - uu) + 1, 0.9 * (1 - uu))
        ls = int(400 * eob(ramp(t, T_TITLE + 0.05, T_TITLE + 0.8)))
        if ls > 8:
            logo_px = (logo(ls), 960 - ls // 2, 360 - ls // 2)
        sub_in = 1 - ramp(t, T_GALA - 0.3, T_GALA)
        put(fg, "TARRACO AWARDS", 150, 960, 650, "L", 80 - 56 * eo(ramp(t, T_TITLE + 0.3, T_TITLE + 1.5)), eo(ramp(t, T_TITLE + 0.3, T_TITLE + 1.0)), 1, metal=ramp(t, T_TITLE + 0.5, T_TITLE + 3.5))
        put(fg, "TARRACO IMPORT EXPORT", 44, 960, 790, "R", 26, eo(ramp(t, 55.0, 55.8)) * sub_in * 0.9)
        if t >= T_GALA:
            e = eo((t - T_GALA) / 0.3)
            put(fg, "QUE EMPIECE LA GALA", 76, 960, 800, "L", 30, clamp((t - T_GALA) / 0.08), 1 + 0.3 * (1 - e), metal=ramp(t, T_GALA, 60.5))
        for (vx, vy, sz, rot, spin, col) in CONF:
            tp = u - 0.05
            if tp < 0 or tp > 4.5: continue
            k = 1.4; px = 960 + vx * (1 - math.exp(-k * tp)) / k; py = 360 + vy * (1 - math.exp(-k * tp)) / k + 0.5 * 780 * tp * tp
            a = rot + spin * tp; c, s = math.cos(a), math.sin(a); w2, h2 = sz, sz * 0.5 * abs(math.cos(a * 1.7 + 1)) + 2
            pts = [(px + x * c - y * s, py + x * s + y * c) for x, y in ((-w2, -h2), (w2, -h2), (w2, h2), (-w2, h2))]
            d.polygon(pts, fill=col + (int(255 * (1 - ramp(tp, 3.2, 4.5))),))
        for (sx, sy, sz, ph0, sp) in STARS:
            a = (0.5 + 0.5 * math.sin(t * sp + ph0)) * ramp(t, T_TITLE + 1.0, T_TITLE + 2.0)
            if a > 0.05: star(d, sx, sy, sz * a, a)
    # polvo en suspensión
    if dust > 0:
        for (x0, y0, v, sz, ph0, tw) in DUST:
            a = dust * (0.5 + 0.5 * math.sin(t * tw + ph0)) * (1 - 0.7 * ramp(t, 52, 52.1)) if t < T_TITLE else dust * 0.8
            yy = (y0 - v * t) % H
            d.ellipse([x0 - sz, yy - sz, x0 + sz, yy + sz], fill=(200, 240, 244, int(200 * a)))

    fg.alpha_composite(ov)
    # --- composición ---
    low = bg(t, I, B, spd, seed, rays).astype(np.uint8)
    base = Image.fromarray(low).resize((W, H), Image.BICUBIC)
    if photo is not None: base = Image.blend(base, photo, 0.6)
    black = Image.new("RGBA", (W, H), (0, 0, 0, 255))
    fgb = Image.alpha_composite(black, fg).convert("RGB")
    gl = fgb.resize((LW, LH), Image.BOX).filter(ImageFilter.GaussianBlur(5)).resize((W, H), Image.BICUBIC)
    gl2 = fgb.resize((LW // 2, LH // 2), Image.BOX).filter(ImageFilter.GaussianBlur(7)).resize((W, H), Image.BICUBIC)
    comp = Image.alpha_composite(base.convert("RGBA"), fg).convert("RGB")
    arr = np.asarray(comp, np.float32) + np.asarray(gl, np.float32) * 0.9 + np.asarray(gl2, np.float32) * 0.7
    # golpes: destello y sacudida
    shake = 0.0
    for te, kind, s in EV:
        dt = t - te
        if dt < 0 or dt > 1.5: continue
        if kind == "boom": flash = max(flash, 0.85 * s * math.exp(-dt * 7)); shake += 16 * s * math.exp(-dt * 8)
        elif kind == "hit": flash = max(flash, 0.22 * s * math.exp(-dt * 14)); shake += 4 * s * math.exp(-dt * 12)
    if logo_px:
        (lim, lm), lx, ly = logo_px; reg = arr[ly:ly + lim.height, lx:lx + lim.width]
        a = (np.asarray(lm, np.float32) / 255)[..., None]; reg[:] = reg * (1 - a) + np.asarray(lim, np.float32) * 0.95 * a
    vig, grain = post_arrays()
    arr = arr * vig + grain[int(t * FPS) % 4]
    if shake > 0.5:
        dx, dy = int(shake * math.cos(t * 37)), int(shake * math.sin(t * 53))
        arr = np.roll(arr, (dy, dx), axis=(0, 1)); ca = int(shake * 0.35)
        if ca: arr[..., 0] = np.roll(arr[..., 0], ca, axis=1); arr[..., 2] = np.roll(arr[..., 2], -ca, axis=1)
    arr = arr + 255 * min(flash, 0.95)
    arr *= ramp(t, 0, 0.5) * (1 - ramp(t, T_FADE, DUR))
    return np.clip(arr, 0, 255).astype(np.uint8)

def _job(i): return frame(i / FPS).tobytes()

if __name__ == "__main__":
    os.makedirs(os.path.join(HERE, "work"), exist_ok=True)
    if len(sys.argv) > 2 and sys.argv[1] == "--preview":
        for a in sys.argv[2:]:
            Image.fromarray(frame(float(a))).save(os.path.join(HERE, "work", "prev_%s.png" % a)); print("prev", a)
        sys.exit()
    import imageio_ffmpeg
    from multiprocessing import Pool
    out = os.path.join(HERE, "work", "video.mp4"); n = int(DUR * FPS)
    ff = subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (W, H), "-r", str(FPS),
                           "-i", "-", "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", out], stdin=subprocess.PIPE)
    with Pool(max(1, (os.cpu_count() or 2) - 1)) as p:
        for k, b in enumerate(p.imap(_job, range(n), chunksize=3)):
            ff.stdin.write(b)
            if k % 150 == 0: print("frame %d/%d" % (k, n), flush=True)
    ff.stdin.close(); ff.wait(); print("ok", out)
