# Tarraco Awards 🏆

Votaciones en directo para la gala. Node ≥ 22.5 (probado en 24), datos en **Postgres** y pocas dependencias (`pg`, `qrcode`). Todo sigue siendo en directo (SSE): móviles, pantalla grande y panel se actualizan al instante.

- **Local** (portátil, sin instalar nada): usa PGlite, un Postgres embebido que guarda en `data/pgdata`.
- **Internet** (gratis): Render ejecuta el servidor y Supabase guarda los datos. Guía completa más abajo.

## Puesta en marcha local

```powershell
npm install
npm run seed
npm start
```

Al arrancar imprime la URL de participantes, la de administración (/admin) y la contraseña. Si no defines ADMIN_PASSWORD, se genera una y se guarda en data/admin-password.txt.

| Variable | Para qué |
|---|---|
| PORT | Puerto (por defecto 3000) |
| ADMIN_PASSWORD | Contraseña del panel (obligatoria si usas DATABASE_URL) |
| DATABASE_URL | Cadena de conexión Postgres (Supabase). Sin ella se usa la base local embebida |
| PUBLIC_URL | URL pública fija del QR (si no, se puede editar en el panel; por defecto, IP local) |
| DATA_DIR | Dónde guardar la base local y la contraseña generada (por defecto ./data) |
| TRUST_PROXY=1 | Solo si va detrás de un proxy HTTPS (Render, Nginx, Caddy…) |
| PG_POOL | Conexiones máximas a Postgres (por defecto 8) |

`npm run seed` carga los 18 premios (los 3 últimos —Jekyll i Mr. Hyde, Millor Camuflatge y Putu Crack— salen sin nominados: añádelos en `/admin` antes de lanzarlos) (se puede repetir: no duplica ni toca lo existente). Con DATABASE_URL definida carga en esa base de datos. Pruebas: `npm test` (63 pruebas; `TEST_DATABASE_URL` las lanza contra un Postgres vacío en vez de PGlite).

## Despliegue gratis en internet (Render + Supabase)

Cada `git push` a `main` redespliega solo: Render vigila el repositorio (el de GitHub, replicado desde Forgejo).

1. **Supabase** (datos): supabase.com → New project (región de la UE, guarda la contraseña de la base de datos). Pulsa **Connect** → **Session pooler** y copia la cadena (host `…pooler.supabase.com`, puerto 5432, usuario `postgres.<ref>`); sustituye `[YOUR-PASSWORD]`. Se usa el pooler porque Render solo tiene IPv4 y la conexión directa de Supabase es IPv6.
2. **Cargar los premios** (una vez, desde tu PC, sin guardar la cadena en ningún fichero): `$env:DATABASE_URL='<cadena>'; npm run seed`. Las tablas se crean solas en el primer arranque.
3. **Render** (servidor): render.com → New → **Blueprint** → elige el repositorio de GitHub; lee `render.yaml`. Pide tres valores: `DATABASE_URL` (la cadena), `ADMIN_PASSWORD` (la que quieras) y `PUBLIC_URL` (déjala vacía al principio).
4. Al terminar tendrás una dirección `https://tarraco-awards.onrender.com` (o similar). Ponla en `PUBLIC_URL` (Environment) para que el QR apunte ahí, y vuelve a desplegar. **Imprime/proyecta el QR solo después de esto.**
5. Abre `/admin`, sube las fotos en Personas/Categorías y prueba con tus móviles.

**Antes de la gala (checklist):**
- Render gratis se duerme a los 15 min sin visitas y tarda ~1 min en despertar: abre `/pantalla` unos 10 min antes y no la cierres.
- Supabase gratis pausa el proyecto tras ~1 semana sin actividad: entra al panel de Supabase unos días antes y pulsa Restore si aparece pausado.
- No hagas `git push` durante la gala (redespliega y corta las conexiones unos segundos).
- Haz un ensayo completo con varios móviles con datos 4G, no solo wifi.
- Comprueba los términos de Render para uso no comercial/interno; si te preocupa, el plan de pago más barato elimina el sueño.
- **Plan B**: la etiqueta `v1-sqlite-local` es la versión anterior para portátil con SQLite (`git checkout v1-sqlite-local`). La versión actual también funciona en el portátil sin DATABASE_URL.

**El QR es permanente**: fija la URL antes de imprimir/proyectar el QR y no la cambies.

## Uso en la gala (votación por rondas, estilo Kahoot)

Se maneja todo desde **`/admin`**. La barra fija de arriba siempre muestra el estado de la gala, los conectados y si la pantalla está lista. Secciones (atajo: teclas **1-6**, sin estar escribiendo): **Control** (botón principal de cada fase, ronda en curso con votos y ajustes, mando rápido de la pantalla —intro y voz— y lista de rondas), **Pantalla** (estado, intro, voz y locutor profesional), **Premios** (tarjetas plegables), **Personas**, **Resultados** y **Ajustes** (tiempo por ronda, QR y URL, copias, reiniciar). Proyecta **`/pantalla`** en el proyector (QR, cuenta atrás, ganador).

1. **Abrir sala de espera**: los móviles que escanean el QR ven "Estás dentro" y cuántos hay conectados. La cuenta es anónima (no se guardan nombres).
2. **Lanzar ronda**: primero se **presenta el premio y luego cada nominado, uno a uno** (botón "Siguiente nominado"; la pantalla grande dice su nombre con voz grave). Tras el último, se abre la votación: todos votan a la vez, con cuenta atrás opcional (tiempo por ronda configurable; 0 = sin límite). Cada móvil cabe en una pantalla, sin scroll. En el móvil hay un botón **ES / EN** (arriba a la derecha) para ver la interfaz en inglés; se recuerda en ese móvil y también vale `/?lang=en`. Premios, textos y comentarios también salen en inglés: `traducciones_en.json` (español → inglés) rellena al arrancar lo que esté vacío, y se puede editar a mano en el admin (campos «en inglés» de cada premio y nominado). Lo que no tenga inglés se ve en español; los nombres de las personas no se traducen. La presentación se puede desactivar en "Opciones de ronda" o saltar con "Abrir votación ya".
   - **Voz** (solo se maneja desde el admin, tarjeta "Voz de la pantalla grande"): activarla y "Probar voz". En `/pantalla` basta un clic o una tecla una vez (el navegador lo exige). Dice el premio con su texto, cada nominado, "Abierta la votación" y el ganador, **siempre con las grabaciones de locutor** (no hay voz sintética del navegador).
   - **Locutor (mp3 propios)**: voz hecha en ElevenLabs (u otro servicio) y subida desde el admin, tarjeta "Locutor profesional". Suena igual en cualquier PC. Pasos: (1) "Descargar lista de frases" (premios con su texto, nombres de nominados y frases fijas, numeradas; el botón "Solo las que faltan" baja solo lo que aún no tiene audio, con su nombre de archivo; `intro/frases_locutor.txt` es una copia de esa lista con los datos de ejemplo). De cada nominado el locutor dice dos frases seguidas, cada una con su audio: el nombre ("Adela") y, si lo tiene, el comentario ("por barranquismo sin cuerda"). Así un nombre se graba una sola vez aunque salga en varios premios; (2) crear cada frase en ElevenLabs y descargar el mp3; (3) renombrar cada archivo con su número (`01.mp3`, `02.mp3`…); (4) "Subir mp3…" y seleccionarlos todos. Se guardan en la base de datos. Alternativa por línea de comandos: `$env:ADMIN_PASSWORD='…'; node intro/subir_locutor.mjs "<carpeta con 02.mp3, 04.mp3…>" [url]` (empareja cada número con la frase del servidor, que es la misma numeración del admin, y lista lo que aún falta). Si falta alguna frase, esa frase no suena. Si cambias premios o nombres, descarga la lista otra vez y sube solo las nuevas.
   - **Música del ganador**: al revelar un ganador suena una pieza épica de 14 s (subida, golpe a los 2 s con confeti y flash, "drop" moderno y remate); el nombre se dice justo tras el golpe y la música de fondo se aparta mientras dura. Va con los efectos (se activan juntos) y se regenera con `python intro/ganador.py` (`public/sfx/ganador.mp3`).
   - **Música de fondo** (admin → Pantalla, tarjeta "Música de fondo"): bucle suave y continuo en `/pantalla` (91 s, misma armonía que la intro), con volumen de 0 a 100 (0 = sin música; por defecto 30). Baja sola mientras habla la voz y se calla durante la intro. Se regenera con `python intro/ambiente.py` (`public/sfx/ambiente.mp3`).
   - **Intro en vídeo** (admin → Control o Pantalla): "▶ Reproducir intro" la lanza en `/pantalla` a pantalla completa y con audio (1 min); "⏹ Parar" la corta. El vídeo es `public/video/intro.mp4`, se precarga al abrir `/pantalla` y requiere el mismo clic inicial que la voz. El primer clic en `/pantalla` pone la página en pantalla completa; si no, pulsa F11. Las fuentes del montaje (música, efectos, imagen y mezcla de voz) están en `intro/`; `python intro/montar.py` regenera el vídeo con las voces de `intro/voz/`.
3. **Cerrar votación** (o se cierra sola al llegar a 0): nadie puede votar y el resultado sigue oculto.
4. **Revelar resultado**: aparece el ganador en grande, con confeti. Un solo ganador por premio; si empatan, salen todos los empatados.
   - **Canción del premio**: cada premio puede tener una canción (mp3) que suena en `/pantalla` al revelar su ganador, gane quien gane, en lugar de la música épica. En *Premios* → «🎵 Subir canciones…» se suben varias de golpe con el nombre `01-Gasolina.mp3` (el número es el del premio en el orden de la gala), o una a una desde la tarjeta de cada premio. Primero suena la subida de tensión de siempre (2 s); en el golpe se corta y entra la canción justo en su «Golpe en el seg.» (el trozo anterior no suena), con el flash y el nombre. Cada una tiene «Golpe en el seg.» (el segundo de la canción donde quieres que explote), «Dura (s)» y volumen, y un botón ▶ Probar. Baja a la mitad mientras se dice el nombre y se corta con suavidad al pasar de pantalla. La pantalla la descarga al cerrar la votación (antes el servidor no la ofrece).
   - **Ganador fijo** (solo admin): en *Resultados*, el botón «☆ Fijar como ganador» de un nominado hace que gane su premio pase lo que pase en las urnas (se le suma un voto más que al segundo; la pantalla y los móviles no lo saben). Uno por premio. En producción se marcan de golpe con `intro\fijar_ganadores.ps1` (lista editable en `intro/fijar_ganadores.mjs`; `-Quitar` los quita todos).
5. **Siguiente ronda** y así hasta **la final**, que muestra la lista de ganadores. También puedes lanzar o repetir cualquier categoría desde la lista de rondas.

- Durante la votación solo el admin ve los conteos. Los móviles y la pantalla ven únicamente cuántos han votado.
- Mientras la ronda esté abierta se puede cambiar el voto (opcional).
- **Trucar el resultado**: en Control (al cerrar o revelar) y en Resultados, cada nominado tiene "Hacer ganador" y ajustes ±1. El ajuste se suma a los votos reales, se ve al instante en pantalla y móviles (también con el resultado ya revelado) y no se expone al público; "Reiniciar categoría" lo quita.
- **Categorías y nominados**: crear/editar/ordenar/ocultar, entre 2 y 6 nominados, foto por nominado (se reduce a 800 px en el navegador). Una categoría necesita al menos 2 nominados para poder lanzarse.
- **Personas**: biblioteca de personas con foto, que se guarda y se reutiliza en cualquier categoría o en futuras galas (desde un nominado, "Guardar en biblioteca").
- **Resultados**: en vivo con barras. **Herramientas**: copia manual, exportar JSON, reiniciar votos (pide escribir `REINICIAR`). En Resultados hay **reinicio masivo**: casilla en cada premio, "Marcar todos" y "Reiniciar seleccionados" (con copia previa).
- **Premios y comentarios**: cada nominado tiene *nombre* y *comentario* (opcional) por separado ("Adela" + "por barranquismo sin cuerda"); el locutor los lee juntos ("Adela, por barranquismo sin cuerda"), la pantalla y el móvil muestran el comentario más pequeño debajo. El botón "Separar en nombre y comentario" (pestaña Premios) convierte los nominados antiguos sin cambiar lo que dice el locutor. Cada premio muestra si está listo (mínimo 2 nominados), oculto, jugado o sin fotos.
- **Personas**: si borras a alguien de la biblioteca, ya no sale en la lista "Sin foto" aunque siga de nominado (se guarda en el ajuste `hidden_people`; si vuelve a la biblioteca, vuelve a salir). Contador de quién no tiene foto y subida de fotos en lote por nombre de archivo (barra de progreso); la biblioteca guarda solo el nombre ("Adela, por…" -> "Adela"). El locutor también lee solo el nombre, salvo grupos de varias personas ("Imma, Cristi, Melchor y Kelly"), que se leen enteros y necesitan su propio audio.
- Diseño: paleta, tipografía y motivos en `DESIGN.md`. El logo es `public/logo.jpg`. Gill Sans (Regular y Light) va incluida en `public/fonts/`.
- Skills de diseño del proyecto (antislop) en `.claude/skills/`.

## Cómo está resuelta la fiabilidad

- Estado de la gala, votos, sesiones y fotos en Postgres (Supabase mantiene copias y réplicas): sobreviven a reinicios y redespliegues del servidor. Las fotos viven dentro de la base de datos, no en el disco del servidor.
- Voto = transacción con clave única (votante, categoría): no hay doble voto ni con peticiones simultáneas. Cada voto toma un bloqueo compartido sobre la fase y cualquier cambio de fase (cerrar, revelar) lo toma exclusivo, así que un voto nunca se cuela a medias. Reintentar el mismo voto es idempotente.
- El móvil solo muestra "Voto registrado" cuando el servidor lo confirma.
- Tiempo real por SSE + sondeo cada 5 s de respaldo + refresco al volver a la pestaña o recuperar red. El estado común se calcula una sola vez por cambio aunque lo pidan 50 móviles.
- La fase de la gala, la ronda activa y su cuenta atrás viven en la base de datos: si el servidor se reinicia en plena ronda, los móviles vuelven al mismo punto. La cuenta atrás usa el reloj del servidor, no el del móvil.
- Copias automáticas (instantáneas JSON, últimas 40) en la tabla `backups` en cada cambio de fase importante y antes de cualquier borrado.
- Conectados = dispositivos (no personas) con el stream abierto o vistos en los últimos 15 s (el sondeo de la página es cada 5 s). Un móvil con la pantalla apagada deja de contar a los 15 s y vuelve al despertar. Al cerrar la pestaña el móvil avisa y deja de contar al instante. Un móvil y un PC de la misma persona suman 2, y una ventana privada cuenta como otro dispositivo (el sistema es anónimo: no hay forma de saber que son la misma persona). Solo en memoria; admin y pantalla no cuentan.
- Anonimato: el votante es un identificador aleatorio del dispositivo guardado como hash; nunca se expone ni hay datos personales.
- Las tablas llevan RLS activado sin políticas: aunque Supabase exponga su API REST, nadie puede leerlas sin la conexión directa del servidor.
- Límite conocido: sin cuentas, quien use ventana privada o borre cookies **y** almacenamiento local aparece como dispositivo nuevo. Para una cena de confianza es suficiente.
