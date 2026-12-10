"""Guion y línea de tiempo del vídeo de intro (fuente única para audio, vídeo y mezcla de voz).
Todos los tiempos en segundos. Para cambiar el ritmo se edita aquí."""

DUR = 62.0          # duración total del vídeo
W, H, FPS = 1920, 1080, 30
SR = 44100

# Voz en off: (id, inicio, texto). El archivo de voz de cada línea se llama NN.mp3 (o .wav) dentro de intro/voz/.
VOZ = [
    (1, 3.2, "Buenas noches, compañeros."),
    (2, 6.6, "Esta noche no es una cena cualquiera."),
    (3, 10.4, "Esta noche… se hace justicia."),
    (4, 14.0, "Un año de reuniones eternas, mesas con vida propia y modelitos de pasarela."),
    (5, 20.0, "De coletillas que ya son parte del mobiliario… y de relojes que nunca llegan a su hora."),
    (6, 27.5, "Dieciocho premios. Un solo veredicto."),
    (7, 31.5, "Y hoy no decide ningún jurado. Decidís vosotros."),
    (8, 37.0, "Sacad el móvil, escanead el código y votad."),
    (9, 42.0, "Habrá risas, habrá nervios… y alguien que se lo tomará demasiado en serio."),
    (10, 49.3, "Señoras y señores…"),
    (11, 52.2, "Bienvenidos a los Tarraco Awards."),
    (12, 57.5, "Que empiece la gala."),
]

# Tarjetas de premios del montaje (inicio, nombre exacto del premio). Cada una dura hasta la siguiente (la última, hasta T_CARDS_END).
CARDS = [
    (14.0, "El imperio de los folios"),
    (15.5, "La pasarela tiene nombre propio"),
    (17.0, "Optimismo nivel experto"),
    (18.5, "El Daddy Yankee de la oficina"),
    (20.0, "Marca registrada: edición sonora"),
    (21.5, "Plantilla con patas"),
    (23.0, "Si respira, se puede vender"),
    (24.0, "Reloj sin cobertura"),
    (25.5, "Madridismo sin fronteras"),
    (26.0, "La dulce tentación"),
    (26.5, "Google tiene competencia"),
]
T_CARDS_END = 27.5

# Hitos de la animación (los usan vídeo y audio a la vez)
T_FLASH_OPEN = 6.4      # el haz de luz estalla
T_JUSTICIA = 10.4       # golpe "se hace justicia"
N_PREMIOS = 18          # cuántos premios tiene la gala (cuenta del vídeo y "PREMIO nn / N")
T_COUNT0, T_COUNT1 = 27.5, 29.5   # cuenta 0 -> N_PREMIOS
T_VEREDICTO = 29.8
T_JURADO = 31.5
T_DECIDIS = 34.2
T_PHONE = 36.8
T_TAP = 39.0
T_RISAS, T_NERVIOS, T_SERIO = 42.6, 44.0, 46.2
T_PHONE_OUT = 48.0      # el móvil atraviesa la pantalla
T_SENORES = 49.3
T_DIP = 52.0            # todo se apaga antes del golpe
T_TITLE = 53.5          # GOLPE final + título
T_GALA = 57.5
T_FADE = 61.0

# Eventos de sonido: (tiempo, tipo, fuerza 0-1). Tipos: boom, hit, tick, pop, whoosh (sube hacia el tiempo), sparkle, riser
def eventos():
    ev = []
    ev += [(T_FLASH_OPEN, "boom", 0.55), (T_FLASH_OPEN - 1.6, "riser", 0.5)]
    ev += [(T_JUSTICIA, "boom", 0.8), (T_JUSTICIA - 0.7, "whoosh", 0.7)]
    ev += [(3.2, "sparkle", 0.4), (6.6, "whoosh", 0.4), (8.0, "tick", 0.5)]
    for i, (t, _) in enumerate(CARDS):
        ev += [(t, "hit", 0.55 if i < 8 else 0.45), (t, "whoosh", 0.35)]
    ev += [(T_CARDS_END, "boom", 0.6)]
    # cuenta 0->N_PREMIOS con la misma curva que el vídeo
    for n in range(1, N_PREMIOS + 1):
        ev.append((T_COUNT0 + (T_COUNT1 - T_COUNT0) * (1 - (1 - n / N_PREMIOS) ** 0.5), "tick", 0.6))
    ev += [(T_VEREDICTO, "hit", 0.7), (T_JURADO, "whoosh", 0.4), (33.0, "tick", 0.8), (T_DECIDIS, "boom", 0.85), (T_DECIDIS - 0.6, "whoosh", 0.6)]
    ev += [(T_PHONE - 0.8, "whoosh", 0.5), (T_PHONE, "hit", 0.4), (T_TAP, "pop", 0.8), (40.9, "sparkle", 0.6)]
    for k in range(10):
        ev.append((38.2 + k * 0.33, "pop", 0.25))
    ev += [(T_RISAS, "pop", 0.9), (T_NERVIOS, "pop", 0.9), (T_SERIO, "pop", 0.9)]
    ev += [(T_PHONE_OUT - 0.2, "whoosh", 0.8), (T_PHONE_OUT + 0.8, "boom", 0.45)]
    ev += [(T_SENORES - 0.2, "whoosh", 0.3), (T_DIP - 2.6, "riser", 0.8)]
    ev += [(T_TITLE, "boom", 1.0), (T_TITLE, "sparkle", 1.0), (T_TITLE + 0.3, "sparkle", 0.8), (T_GALA, "hit", 0.5), (T_GALA, "sparkle", 0.6)]
    return sorted(ev)


# Música: acordes por tramo (Am F C G) a 120 BPM desde T_BEAT0
BPM, T_BEAT0 = 120, 14.0
BEAT = 60.0 / BPM
