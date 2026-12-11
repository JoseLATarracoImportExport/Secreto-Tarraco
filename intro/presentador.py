"""Presentador del intro a partir de una foto (intro/presentador.webp|png|jpg, con el fondo transparente): la cabeza se mueve
un poco al hablar y la mandíbula se abre y se cierra con el volumen de la voz (efecto «foto que habla»). Lo usa asistente.py.
Las coordenadas están en píxeles de la foto original (1599x2000). Si se cambia de foto hay que recolocar BOCA_X/BOCA_Y y compañía:
  python intro/asistente.py --preview 3.0 6.0   y mirar intro/work/asist_*.png"""
import os, math
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter

HERE = os.path.dirname(os.path.abspath(__file__))
CROP = (20, 340, 1580, 2000)        # trozo de la foto que se usa (busto)
ESCALA = 0.66                       # tamaño del busto en pantalla respecto a la foto
BOCA_X, BOCA_Y = 798, 926           # centro de la boca y línea donde se «parte» (bajo los dientes de arriba)
BOCA_ANCHO = 150                    # hasta dónde llega el movimiento de la mandíbula a los lados
BARBILLA = (1010, 1100)             # el movimiento se apaga entre estas dos alturas (barbilla -> cuello)
ABRE_MAX = 44                       # apertura máxima de la boca (px de la foto)
CUELLO = (800, 1150)                # punto sobre el que pivota la cabeza

def find_photo():
    for ext in ("webp", "png", "jpg", "jpeg"):
        p = os.path.join(HERE, "presentador." + ext)
        if os.path.exists(p): return p
    return None

_cache = {}
def base():
    if "b" not in _cache:
        im = Image.open(find_photo()).convert("RGBA").crop(CROP)
        w, h = im.size; im = im.resize((int(w * ESCALA), int(h * ESCALA)), Image.LANCZOS)
        a = np.asarray(im, np.float32)
        # contorno limpio: sin halo blanco ni dientes de sierra del recorte
        al = a[..., 3] / 255.0
        _cache["b"] = a
    return _cache["b"]

def S(x, y):  # coordenadas de la foto original -> del busto escalado
    return (x - CROP[0]) * ESCALA, (y - CROP[1]) * ESCALA

def jaw(a, mouth):
    """Abre la boca: la parte de abajo (labio inferior y barbilla) baja y entre los dientes y el labio asoma el interior de la boca."""
    d = ABRE_MAX * ESCALA * mouth
    if d < 0.6: return a
    cx, ys = S(BOCA_X, BOCA_Y); y1, y2 = BARBILLA[0] - CROP[1], BARBILLA[1] - CROP[1]; y1 *= ESCALA; y2 *= ESCALA
    wx = BOCA_ANCHO * ESCALA
    x0, x1, y0, ye = int(cx - wx * 1.2), int(cx + wx * 1.2), int(ys - 14 * ESCALA), int(y2 + 4)
    reg = a[y0:ye, x0:x1]
    h, w = reg.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    gx = np.cos(np.pi / 2 * np.clip(np.abs(xx + x0 - cx) / wx, 0, 1)) ** 2
    ramp = 7 * ESCALA
    gy = np.clip((yy + y0 - ys) / ramp, 0, 1) * (1 - np.clip((yy + y0 - y1) / (y2 - y1), 0, 1) ** 2 * (3 - 2 * np.clip((yy + y0 - y1) / (y2 - y1), 0, 1)))
    D = d * gx * gy
    out = np.empty_like(reg)
    for c in range(4): out[..., c] = map_coordinates(reg[..., c], [np.clip(yy - D, 0, h - 1), xx], order=1, mode="nearest")
    # interior de la boca: elipse oscura (más clara y rosada abajo: la lengua) bajo los dientes de arriba
    hw = (78 - 8 * (1 - mouth)) * ESCALA; hh = d * 0.5 + 2.5 * ESCALA; cy = ys - y0 + d * 0.5
    e = np.abs((xx - (cx - x0)) / hw) ** 2.6 + ((yy - cy) / hh) ** 2     # algo más «cuadrada» arriba: tapa los restos de dientes estirados en las comisuras
    m = np.clip((1 - e) * 3.2, 0, 1)
    m = gaussian_filter(m, 0.9)
    v = np.clip((yy - (cy - hh)) / (2 * hh), 0, 1)[..., None]
    cav = np.array([52, 16, 24], np.float32) * (1 - v) + np.array([150, 62, 72], np.float32) * v * np.clip(mouth * 1.6, 0.35, 1)
    # sombra del labio de arriba sobre el interior
    top = np.clip(1 - (yy - (cy - hh)) / (6 * ESCALA), 0, 1)[..., None]
    cav = cav * (1 - top * .55)
    out[..., :3] = out[..., :3] * (1 - m[..., None]) + cav * m[..., None]
    a = a.copy(); a[y0:ye, x0:x1] = out
    return a

def avatar(t, mouth, speaking):
    a = base()
    # la apertura sigue la voz con un poco de variación para que no parezca un metrónomo
    m = float(np.clip(mouth * (0.9 + 0.1 * math.sin(t * 17.0)), 0, 1)) * speaking
    a = jaw(a, m)
    im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA")
    # la cabeza pivota sobre el cuello: inclinación suave y asentimiento con la voz; respira
    cx, cy = S(*CUELLO)
    ang = 0.9 * math.sin(t * 0.55) + 1.6 * m * math.sin(t * 5.0) * speaking
    breath = 1.4 * math.sin(t * 1.7); dy = 3.0 * m + breath
    im = im.rotate(ang, resample=Image.BICUBIC, center=(cx, cy))
    im = im.transform(im.size, Image.AFFINE, (1, 0, 0, 0, 1, -dy), resample=Image.BICUBIC)
    a = np.asarray(im, np.float32); xs = np.arange(im.width, dtype=np.float32)
    a[..., 3] *= np.clip(np.minimum(xs, im.width - 1 - xs) / 110, 0, 1)[None, :]       # bordes laterales difuminados: el busto se funde con el fondo
    return Image.fromarray(a.astype(np.uint8), "RGBA")
