"""Presentador del intro a partir de dos fotos con el fondo transparente: boca cerrada (presentador_cerrada.webp) y boca abierta
(presentador_abierta.webp), misma pose. Al hablar se alternan (sin transición) según el volumen de la voz (solo cambia la zona de la boca y la mandíbula);
la cabeza se mueve un poco. Lo usa asistente.py. Si se cambian las fotos, ajustar CROP y ZONA y mirar:
  python intro/asistente.py --preview 3.0 8.0   (intro/work/asist_*.png)"""
import os, math
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

HERE = os.path.dirname(os.path.abspath(__file__))
CROP = (20, 340, 1580, 2000)        # trozo de la foto que se usa (busto)
ESCALA = 0.66                       # tamaño del busto en pantalla respecto a la foto
ZONA = (800, 1000, 330, 240)        # centro x, y y radios de la zona de boca y mandíbula que se mezcla (px de la foto)
UMBRAL = 0.25                      # volumen (0..1) a partir del cual se ve la boca abierta
CUELLO = (800, 1150)                # punto sobre el que pivota la cabeza

def _path(n):
    for ext in ("webp", "png", "jpg"):
        p = os.path.join(HERE, "presentador_%s.%s" % (n, ext))
        if os.path.exists(p): return p
def find_photo(): return _path("cerrada") if _path("abierta") else None

_cache = {}
def _load(n):
    im = Image.open(_path(n)).convert("RGBA").crop(CROP)
    w, h = im.size
    return np.asarray(im.resize((int(w * ESCALA), int(h * ESCALA)), Image.LANCZOS), np.float32)

def base():
    if "c" not in _cache:
        c, a = _load("cerrada"), _load("abierta")
        h, w = c.shape[:2]
        cx, cy = (ZONA[0] - CROP[0]) * ESCALA, (ZONA[1] - CROP[1]) * ESCALA
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        e = ((xx - cx) / (ZONA[2] * ESCALA)) ** 2 + ((yy - cy) / (ZONA[3] * ESCALA)) ** 2
        mask = gaussian_filter(np.clip((1 - e) * 2.5, 0, 1), 8 * ESCALA)[..., None]
        _cache.update(c=c, a=a, m=mask)
    return _cache

def avatar(t, mouth, speaking):
    B = base()
    # la boca se abre cuando el volumen de la voz pasa del umbral y se cierra cuando baja
    m = float(np.clip(mouth, 0, 1)) * speaking
    w = 1.0 if m > UMBRAL else 0.0      # sin transición: o boca abierta o boca cerrada
    a = B["c"] * (1 - w * B["m"]) + B["a"] * (w * B["m"])
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")
    # la cabeza pivota sobre el cuello: inclinación suave y asentimiento con la voz; respira
    cx, cy = (CUELLO[0] - CROP[0]) * ESCALA, (CUELLO[1] - CROP[1]) * ESCALA
    ang = 0.9 * math.sin(t * 0.55) + 1.6 * m * math.sin(t * 5.0) * speaking
    breath = 1.4 * math.sin(t * 1.7); dy = 3.0 * m + breath
    im = im.rotate(ang, resample=Image.BICUBIC, center=(cx, cy))
    im = im.transform(im.size, Image.AFFINE, (1, 0, 0, 0, 1, -dy), resample=Image.BICUBIC)
    a = np.asarray(im, np.float32); xs = np.arange(im.width, dtype=np.float32)
    a[..., 3] *= np.clip(np.minimum(xs, im.width - 1 - xs) / 110, 0, 1)[None, :]       # bordes laterales difuminados: el busto se funde con el fondo
    return Image.fromarray(a.astype(np.uint8), "RGBA")
