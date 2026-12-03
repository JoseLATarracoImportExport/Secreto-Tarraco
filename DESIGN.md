# Dirección de diseño: Tarraco Awards

Fuente de verdad para cualquier cambio visual (antislop R-37). Paleta y tipografía vienen de la identidad de Tarraco Import Export.

## Design Read
Votación en directo para ~40 compañeros, en móvil, durante una cena de gala. Lenguaje **aurora de gala** con colores de marca (pedido de la empresa: espectacular, que transmita glamour). Dials: ENERGY 3 / RHYTHM 2 / MOTION 3.

## Identidad (dada por la empresa)
| Token | Valor | Uso |
|---|---|---|
| `--teal-dark` | `#284559` | Fondos, bandas de cabecera, degradados, fila líder |
| `--teal` | `#008996` | Acento único: barras, selección, botón principal, numerales grandes |
| `--ink` | `#4a4f54` | Todo el texto sobre superficie clara |
| `--abyss` | `#13263a` | Fondo profundo (sombra del teal fuerte) |
| `--glow` | `#7ed3dc` | Tinte claro del teal para detalles decorativos sobre oscuro |
| Tipografía | Gill Sans Light (300) y Regular (400) | Light para títulos y cifras, Regular para el resto |

El turquesa claro **no** se usa como color de texto pequeño: sobre blanco da 4,2:1 y sobre `#284559` 2,4:1 (WCAG AA exige 4,5:1). Va en rellenos, bordes y texto grande (≥ 24 px o ≥ 18,7 px en negrita).
Texto blanco sobre turquesa solo en negrita ≥ 19 px (botones).

## Por qué (R-31)
- **Fondo aurora**: teal fuerte `#284559` sobre un abismo `#13263a` (sombra del mismo tono) con dos masas de luz teal claro que derivan, dos haces de foco que barren y destellos. Es el degradado de marca pedido por la empresa, y la luz que mueve la sala.
- **Títulos metálicos**: Gill Sans Light grande con brillo que recorre las letras. Es el momento de gala; solo en títulos de pantalla.
- **Carteles de nominados**: foto a sangre con el nombre sobre degradado; al elegir, el elegido sube con halo y los demás se atenúan. El halo y el destello del botón son los únicos efectos de luz fuertes de cada pantalla.
- **Motivo de identidad**: el punto en órbita del emblema repite los puntos sobre curvas del logo.
- **Resultados**: tarjetas blancas con texto gris de marca `#4a4f54` y teal oscuro sobre la aurora; la líder se invierte a degradado teal con destello. Cifras Light grandes que cuentan hacia arriba al llegar votos.
- **Móvil primero**: solo `transform` y `opacity` animados, 2 masas de luz + 2 haces + 16 destellos, sin `backdrop-filter`. Todo se apaga con `prefers-reduced-motion`. Verificado sin desborde horizontal a 320, 360 y 390 px.

## Votación por rondas (móvil: todo en una pantalla)
La pantalla de votar reparte el alto con cabecera + cuadrícula de nominados (2 en columna, 3 con uno ancho arriba, 4 en 2x2) + botón, sin scroll desde 320x568. El voto enviado, la votación cerrada y el resultado de ronda también caben en una pantalla.
- **Momento del ganador**: foto grande con corona, haces de luz giratorios, nombre con brillo metálico, destello y tres ráfagas de confeti (vibración en el móvil). Un solo ganador; con empate salen todos. Los demás nominados quedan en filas compactas debajo.
- **Cuenta atrás**: número Light grande + barra; en los últimos 5 s el número pulsa.
- **/pantalla** (proyector): mismo lenguaje, escalado en vmin; QR y conectados en la sala, tarjetas y cuenta atrás en ronda, ganador a la izquierda y resto a la derecha.

## Panel de administración: plantilla Tarraco ERP
El panel `/admin` es una herramienta interna y usa los tokens de la guía de estilo del ERP (`--pc-*`, fichero `Styleguide · Tarraco ERP_files/shell_VaTw.css`): acento `#0f7e8c` (4,8:1 sobre blanco, apto para texto), acento oscuro `#0a5562`, fondo `#f6f8fa`, bordes `#dde3e8`, texto `#14202b`, radio 8 px, sombra de tarjeta suave e Inter con fallback del sistema (sin cargar fuentes de internet). Los tokens están al principio de `public/admin.css` (`body.admin`). La web de participantes mantiene la identidad de marca de arriba.

## Fuentes
Gill Sans Regular (`public/fonts/GillSans-Regular.ttf`) y Gill Sans Light (`public/fonts/GillSans-Light.otf`) se sirven desde el propio servidor, así que todos los móviles ven la misma tipografía sin depender de lo instalado (la de sistema queda como respaldo). Cubren acentos, ñ, ç y signos españoles; no incluyen el símbolo €. Licencia: uso con los derechos de la empresa sobre Gill Sans (Monotype).
