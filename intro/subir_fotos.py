"""Sube a la gala las fotos de las personas desde una carpeta, emparejando por NOMBRE.
La foto se llama como la persona: "Susana.jpg", "Jordi Roca.png", "Nuria M.jpeg"... Da igual mayúsculas, tildes y espacios.
Una foto se pone a TODOS los nominados que se llamen así (de cualquier premio), y también se guarda en la biblioteca de Personas.
Un nominado como "Rafa, chico para todo" se empareja con la foto "Rafa" (se usa lo que hay antes de la coma).
Las fotos se reducen a 800 px, igual que hace el panel.

Uso (PowerShell):
  $env:ADMIN_PASSWORD='tu-contraseña'; python intro/subir_fotos.py "C:\\ruta\\fotos" [https://tarraco-awards.onrender.com] [--prueba] [--todas]
  --prueba : solo muestra qué haría, sin subir nada
  --parecidos : además, usa la foto cuyo nombre sale como palabra dentro del nominado ("Nuria" -> "La mesa de Nuria"). Sin esta opción solo lo lista.
  --todas  : también cambia la foto de los nominados que ya tienen una (por defecto solo rellena los que no tienen)"""
import io, json, os, re, sys, unicodedata, urllib.request, urllib.error, http.cookiejar
from PIL import Image, ImageOps

args = [a for a in sys.argv[1:] if not a.startswith('--')]
flags = {a for a in sys.argv[1:] if a.startswith('--')}
if not args or not os.environ.get('ADMIN_PASSWORD'):
    sys.exit(__doc__)
DIR = args[0]
BASE = (args[1] if len(args) > 1 else 'https://tarraco-awards.onrender.com').rstrip('/')
PRUEBA, TODAS, PARECIDOS = '--prueba' in flags, '--todas' in flags, '--parecidos' in flags
norm = lambda s: re.sub(r'[^a-z0-9]+', ' ', ''.join(c for c in unicodedata.normalize('NFKD', str(s).lower()) if not unicodedata.combining(c))).strip()

def key(s):
    s = unicodedata.normalize('NFKD', str(s)); s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]', '', s.lower())
def spoken(n):  # "Adela, por barranquismo" -> "Adela"; un grupo ("Imma, Cristi, Melchor y Kelly") se queda entero
    n = n.strip(); parts = [p.strip() for p in n.split(',')]
    grupo = len(parts) > 1 and not re.search(r'["“”()]', n) and (len(parts) > 2 or ' y ' in n) and all(p and all(w == 'y' or w[:1].isupper() for w in p.split()) for p in parts)
    return n if grupo else (re.split(r'[,(]', n)[0].replace('"', '').strip() or n)

jar = http.cookiejar.CookieJar()
op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
def call(method, url, body=None, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(BASE + url, data=data, method=method, headers={'Content-Type': 'application/json' if raw is None else 'image/jpeg'})
    try:
        with op.open(req, timeout=60) as r: return json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        msg = e.read().decode('utf-8', 'ignore')[:200]; raise SystemExit('Error %s en %s: %s' % (e.code, url, msg))

call('POST', '/api/admin/login', {'password': os.environ['ADMIN_PASSWORD']})
ov = call('GET', '/api/admin/overview')
noms = [n for c in ov['categories'] for n in c['nominees']]
people = {key(p['name']): p for p in ov['people']}

def jpeg(path):
    im = ImageOps.exif_transpose(Image.open(path)).convert('RGB'); im.thumbnail((800, 800))
    b = io.BytesIO(); im.save(b, 'JPEG', quality=86, optimize=True); return b.getvalue()

files = sorted(f for f in os.listdir(DIR) if f.lower().endswith(('.jpg', '.jpeg', '.png', '.webp')))
if not files: sys.exit('No hay fotos (.jpg .png .webp) en ' + DIR)
done, sin_match, puestas = set(), [], 0
for f in files:
    stem = re.sub(r'\s*\(\d+\)$', '', os.path.splitext(f)[0]); k = key(stem)
    dest = [n for n in noms if k in (key(n['name']), key(spoken(n['name'])))]
    if not dest: sin_match.append(f); continue
    todo = [n for n in dest if TODAS or not n.get('photo')]
    saltadas = len(dest) - len(todo)
    print('%-28s -> %d nominado(s)%s%s' % (f, len(todo), (' (%d ya tenían foto, se dejan)' % saltadas) if saltadas else '', '  [prueba]' if PRUEBA else ''))
    if PRUEBA: done.add(k); continue
    img = jpeg(os.path.join(DIR, f))
    for n in todo: call('POST', '/api/admin/nominees/%d/photo' % n['id'], raw=img); puestas += 1
    # biblioteca de Personas: se crea o se le pone la foto si no tiene
    nm = spoken(dest[0]['name']) if key(spoken(dest[0]['name'])) == k else stem
    p = people.get(k)
    if not p: p = call('POST', '/api/admin/people', {'name': nm}); p = {'id': p['id'], 'photo': None}
    if TODAS or not p.get('photo'): call('POST', '/api/admin/people/%d/photo' % p['id'], raw=img)
    done.add(k)

# Segundo paso: nominados aún sin foto cuyo nombre CONTIENE el nombre de alguna foto como palabra completa
stems = {f: re.sub(r'\s*\(\d+\)$', '', os.path.splitext(f)[0]) for f in files}
for n in noms:
    if (n.get('photo') and not TODAS) or key(spoken(n['name'])) in done or key(n['name']) in done: continue
    cand = [f for f in files if norm(stems[f]) and (' ' + norm(stems[f]) + ' ') in (' ' + norm(n['name']) + ' ')]
    if not cand: continue
    f = max(cand, key=lambda x: len(norm(stems[x])))
    aplicar = PARECIDOS and not PRUEBA
    print('PARECIDO  %-24s -> "%s"%s' % (f, n['name'], '' if aplicar else '  (no aplicado; usa --parecidos)'))
    if aplicar: call('POST', '/api/admin/nominees/%d/photo' % n['id'], raw=jpeg(os.path.join(DIR, f))); puestas += 1; n['photo'] = 'x'

print('\n%s%d fotos puestas a nominados.' % ('[PRUEBA, no se ha subido nada] ' if PRUEBA else '', puestas))
if sin_match: print('\nFotos que no coinciden con ningún nominado (revisa el nombre del archivo):\n - ' + '\n - '.join(sin_match))
faltan = sorted({spoken(n['name']) for n in noms if key(spoken(n['name'])) not in done and key(n['name']) not in done and not n.get('photo')})
if faltan: print('\nNominados que se quedan sin foto (%d):\n - ' % len(faltan) + '\n - '.join(faltan))
