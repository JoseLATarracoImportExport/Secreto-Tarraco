# Dirección de diseño: Tarraco Awards

Fuente de verdad para cualquier cambio visual (antislop R-37). Paleta y tipografía vienen de la identidad de Tarraco Import Export.

## Design Read
Votación en directo para ~40 compañeros, en móvil, durante una cena de empresa. Lenguaje **Swiss** con colores de marca. Dials: ENERGY 2 / RHYTHM 2 / MOTION 2.

## Identidad (dada por la empresa)
| Token | Valor | Uso |
|---|---|---|
| `--teal-dark` | `#284559` | Fondos, bandas de cabecera, degradados, fila líder |
| `--teal` | `#008996` | Acento único: barras, selección, botón principal, numerales grandes |
| `--ink` | `#4a4f54` | Todo el texto sobre superficie clara |
| `--paper` | `#F7F8F8` | Superficie neutra de contenido |
| Tipografía | Gill Sans Light (300) y Regular (400) | Light para títulos y cifras, Regular para el resto |

El turquesa claro **no** se usa como color de texto pequeño: sobre blanco da 4,2:1 y sobre `#284559` 2,4:1 (WCAG AA exige 4,5:1). Va en rellenos, bordes y texto grande (≥ 24 px o ≥ 18,7 px en negrita).
Texto blanco sobre turquesa solo en negrita ≥ 19 px (botones).

## Por qué (R-31)
- **Swiss**: una familia sans, rejilla con filetes de 1 px, alineación a la izquierda y cifras como elemento de composición. Casa con la paleta sobria de la marca y es legible en un móvil con poca luz.
- **Superficie clara + banda oscura**: el gris de la marca es de texto, así que el contenido va sobre claro. La banda turquesa fuerte con degradado a turquesa claro da el momento de gala (bienvenida, cabecera, confirmación).
- **Diferenciador**: la cifra de votos en Gill Sans Light enorme como protagonista de la fila de resultados, con regla graduada cada 10 % bajo la barra. La fila líder se invierte (fondo turquesa fuerte).
- **Sin glifos ni emoji como iconos**: solo SVG propios (check, flechas) cuando aportan dirección o estado.

## Panel de administración: plantilla Tarraco ERP
El panel `/admin` es una herramienta interna y usa los tokens de la guía de estilo del ERP (`--pc-*`, fichero `Styleguide · Tarraco ERP_files/shell_VaTw.css`): acento `#0f7e8c` (4,8:1 sobre blanco, apto para texto), acento oscuro `#0a5562`, fondo `#f6f8fa`, bordes `#dde3e8`, texto `#14202b`, radio 8 px, sombra de tarjeta suave e Inter con fallback del sistema (sin cargar fuentes de internet). Los tokens están al principio de `public/admin.css` (`body.admin`). La web de participantes mantiene la identidad de marca de arriba.

## Fuentes
No se han adjuntado los archivos. `@font-face` usa primero la Gill Sans instalada en el dispositivo (iOS, macOS, Windows con Office) y después `public/fonts/GillSans-Regular.woff2` y `public/fonts/GillSans-Light.woff2` si existen. Android sin Gill Sans cae a `Calibri`/`sans-serif`; para que todos los móviles la vean igual, añade esos dos archivos (licencia de la empresa).
