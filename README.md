# Tarraco Awards 🏆

Votaciones en directo para la gala. Node ≥ 22.5 (probado en 24), SQLite integrado, **una sola dependencia** (`qrcode`). Sin CDN ni servicios externos: funciona aunque no haya internet en la sala.

## Puesta en marcha

```powershell
npm install
npm start
```

Al arrancar imprime la URL de participantes, la de administración (`/admin`) y la contraseña. Si no defines `ADMIN_PASSWORD`, se genera una y se guarda en `data/admin-password.txt`.

| Variable | Para qué |
|---|---|
| `PORT` | Puerto (por defecto 3000) |
| `ADMIN_PASSWORD` | Contraseña del panel |
| `PUBLIC_URL` | URL pública fija del QR (si no, se puede editar en el panel; por defecto, IP local) |
| `DATA_DIR` | Dónde guardar BD, fotos y copias (por defecto `./data`) |
| `TRUST_PROXY=1` | Solo si va detrás de un proxy HTTPS (Nginx, Caddy…) |

Carga de los 15 premios de la gala con sus nominados: `npm run seed` (se puede repetir: no duplica ni toca lo existente; edítalos en `seed.js` o en `/admin`). Pruebas: `npm test`.

## Cómo desplegarlo para la cena (elige una)

1. **Portátil en la misma wifi** (lo más simple): `npm start`, los móviles deben estar en esa misma red. En el panel → Gala revisa que la URL del QR sea la IP del portátil (`http://192.168.x.x:3000`) y abre el puerto en el firewall de Windows.
2. **Servidor/VPS con dominio y HTTPS** (más fiable si la wifi del lugar es mala; los móviles usan datos): ejecutar con `PUBLIC_URL=https://tu-dominio` detrás de Caddy/Nginx con `TRUST_PROXY=1`. Importante en Nginx: `proxy_buffering off` para `/api/events`.

**El QR es permanente**: fija la URL antes de imprimir/proyectar el QR y no la cambies.

## Uso en la gala (votación por rondas, estilo Kahoot)

Se maneja todo desde **`/admin` → Gala en directo**. Proyecta **`/pantalla`** en el proyector (QR, cuenta atrás, ganador).

1. **Abrir sala de espera**: los móviles que escanean el QR ven "Estás dentro" y cuántos hay conectados. La cuenta es anónima (no se guardan nombres).
2. **Lanzar ronda**: todos votan a la vez en esa categoría, con cuenta atrás opcional (tiempo por ronda configurable; 0 = sin límite). Cada móvil cabe en una pantalla, sin scroll.
3. **Cerrar votación** (o se cierra sola al llegar a 0): nadie puede votar y el resultado sigue oculto.
4. **Revelar resultado**: aparece el ganador en grande, con confeti. Un solo ganador por premio; si empatan, salen todos los empatados.
5. **Siguiente ronda** y así hasta **la final**, que muestra la lista de ganadores. También puedes lanzar o repetir cualquier categoría desde la lista de rondas.

- Durante la votación solo el admin ve los conteos. Los móviles y la pantalla ven únicamente cuántos han votado.
- Mientras la ronda esté abierta se puede cambiar el voto (opcional).
- **Categorías y nominados**: crear/editar/ordenar/ocultar, entre 2 y 4 nominados, foto por nominado (se reduce a 800 px en el navegador). Una categoría necesita al menos 2 nominados para poder lanzarse.
- **Personas**: biblioteca de personas con foto, que se guarda y se reutiliza en cualquier categoría o en futuras galas (desde un nominado, "Guardar en biblioteca").
- **Resultados**: en vivo con barras. **Herramientas**: copia manual, exportar JSON, reiniciar votos (pide escribir `REINICIAR`).
- Copias automáticas en `data/backups/` en cada cambio de fase importante y antes de cualquier borrado.
- Diseño: paleta, tipografía y motivos en `DESIGN.md`. El logo es `public/logo.jpg`. Gill Sans (Regular y Light) va incluida en `public/fonts/`.
- Skills de diseño del proyecto (antislop) en `.claude/skills/`.

## Cómo está resuelta la fiabilidad

- Estado de la gala, votos y sesiones en SQLite (WAL, `synchronous=FULL`): sobreviven a un reinicio brusco.
- Voto = transacción `BEGIN IMMEDIATE` con clave única (votante, categoría): no hay doble voto ni con peticiones simultáneas. Reintentar el mismo voto es idempotente, así que el móvil puede reintentar tras un corte sin duplicar.
- El móvil solo muestra "Voto registrado" cuando el servidor lo confirma.
- Tiempo real por SSE + sondeo cada 5 s de respaldo + refresco al volver a la pestaña o recuperar red.
- La fase de la gala, la ronda activa y su cuenta atrás viven en el servidor: si se reinicia en plena ronda, los móviles vuelven al mismo punto. La cuenta atrás usa el reloj del servidor, no el del móvil.
- Conectados = dispositivos (no personas) con el stream abierto o vistos en los últimos 3 min, para no perder móviles con la pantalla apagada. Al cerrar la pestaña el móvil avisa y deja de contar al instante. Un móvil y un PC de la misma persona suman 2, y una ventana privada cuenta como otro dispositivo (el sistema es anónimo: no hay forma de saber que son la misma persona). Solo en memoria; admin y pantalla no cuentan.
- Anonimato: el votante es un identificador aleatorio del dispositivo guardado como hash; nunca se expone ni hay datos personales.
- Límite conocido: sin cuentas, quien use ventana privada o borre cookies **y** almacenamiento local aparece como dispositivo nuevo. Para una cena de confianza es suficiente.
