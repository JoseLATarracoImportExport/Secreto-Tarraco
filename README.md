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

Datos de ejemplo opcionales: `npm run seed`. Pruebas: `npm test`.

## Cómo desplegarlo para la cena (elige una)

1. **Portátil en la misma wifi** (lo más simple): `npm start`, los móviles deben estar en esa misma red. En el panel → Gala revisa que la URL del QR sea la IP del portátil (`http://192.168.x.x:3000`) y abre el puerto en el firewall de Windows.
2. **Servidor/VPS con dominio y HTTPS** (más fiable si la wifi del lugar es mala; los móviles usan datos): ejecutar con `PUBLIC_URL=https://tu-dominio` detrás de Caddy/Nginx con `TRUST_PROXY=1`. Importante en Nginx: `proxy_buffering off` para `/api/events`.

**El QR es permanente**: fija la URL antes de imprimir/proyectar el QR y no la cambies.

## Uso en la gala

- Panel `/admin` → **Gala**: `Activar` abre la votación (los móviles pasan solos de la bienvenida a las categorías), `Cerrar` deja solo resultados, `Desactivar` vuelve a la bienvenida.
- **Categorías y nominados**: crear/editar/ordenar/ocultar, hasta 4 nominados, foto por nominado (se reduce a 800 px en el navegador).
- **Resultados**: en vivo con barras. **Herramientas**: copia manual, exportar JSON, reiniciar votos (pide escribir `REINICIAR`).
- Copias automáticas en `data/backups/` al cambiar de estado y antes de cualquier borrado.
- Diseño: paleta, tipografía y motivos en `DESIGN.md`. El logo es `public/logo.jpg` (se recorta en círculo por CSS). Para ver Gill Sans en todos los móviles, añade `public/fonts/GillSans-Regular.woff2` y `GillSans-Light.woff2`.
- Skills de diseño del proyecto (antislop) en `.claude/skills/`.

## Cómo está resuelta la fiabilidad

- Estado de la gala, votos y sesiones en SQLite (WAL, `synchronous=FULL`): sobreviven a un reinicio brusco.
- Voto = transacción `BEGIN IMMEDIATE` con clave única (votante, categoría): no hay doble voto ni con peticiones simultáneas. Reintentar el mismo voto es idempotente, así que el móvil puede reintentar tras un corte sin duplicar.
- El móvil solo muestra "Voto registrado" cuando el servidor lo confirma.
- Tiempo real por SSE + sondeo cada 5 s de respaldo + refresco al volver a la pestaña o recuperar red.
- Anonimato: el votante es un identificador aleatorio del dispositivo guardado como hash; nunca se expone ni hay datos personales.
- Límite conocido: sin cuentas, quien use ventana privada o borre cookies **y** almacenamiento local aparece como dispositivo nuevo. Para una cena de confianza es suficiente.
