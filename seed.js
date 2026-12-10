// Carga los premios de la gala (npm run seed). Es idempotente: no repite una categoría que ya existe con el mismo nombre
// y no toca nada de lo que ya hay. Edita aquí o, mejor, desde /admin. Límites: nombre 80, frase 200, nominado 60.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, isGroup } from './db.js';

const dir = path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data'));

const AWARDS = [
  ['El Daddy Yankee de la oficina',
    'Para el compañero que el viernes cambia el chip: lleva el ritmo en las venas y siempre está listo para montar la fiesta.',
    ['Tomas', 'Susana', 'Sun']],
  ['El imperio de los folios',
    'Para la compañera cuya mesa parece tener vida propia entre documentos, carpetas y montañas de papeles. ¡Pero nunca pierde nada… o casi nada!',
    ['Nuria', 'La mesa de Nuria', 'La silla de Nuria']],
  ['La pasarela tiene nombre propio',
    'Para quien nunca deja de sorprendernos con sus modelitos, combinaciones y estilismos. ¡Cada día un desfile y cada jornada una nueva colección!',
    ['Irina', 'Viresh', 'Manuel']],
  ['Google tiene competencia',
    'Para quien siempre tiene respuesta para todo y parece llevar una enciclopedia en la cabeza.',
    ['Rafa, chico para todo', 'Mar Matris', 'Laura, Navision es mío']],
  ['Optimismo nivel experto',
    'Para quien siempre tiene una sonrisa, contagia buen rollo y consigue que hasta los lunes parezcan menos lunes.',
    ['Sebas, por trabajar os hará libres', 'Tomas, "Hola, bon dia, hi ha 200 camions de Procter"', 'Susana, por sus "Holiii" y "Grache"']],
  ['Sobradez nivel experto',
    'Para quien pasea con más estilo que una pasarela de Milán. ¡Actitud, seguridad y mucho flow!',
    ['Jonatan, el semidiós', 'Jordi, ya tú sabe', 'Melchor y su razón', 'Nuria M., salvo error']],
  ['Madridismo sin fronteras',
    'Para quien lleva el escudo del Real Madrid en el corazón, vive cada partido como una final y siempre recuerda quién es el mejor equipo del mundo. ¡Hala Madrid!',
    ['Manuel', 'Ramon', 'Abdel']],
  ['La dulce tentación',
    'Para quien tiene un estómago sin fondo y debilidad por los dulces. Si hay donuts, bollos o chocolate, ¡que nadie se interponga! Homer Simpson tiene competencia.',
    ['Susana', 'Jordi Roca', 'Jordi Dalmau']],
  ['Doble vida Awards',
    'Para quien fuera del trabajo esconde un talento o afición que pocos conocen. Detrás de esa cara de trabajador/a ejemplar… ¡hay toda una vida secreta!',
    ['Nuria J., por Sergio Dalma', 'Jordi, por Superestrella', 'Adela, por barranquismo sin cuerda']],
  ['Reloj sin cobertura',
    'Para quien vive en otra zona horaria: su reloj va a su ritmo y la puntualidad es más bien una sugerencia. ¡Más vale tarde que nunca!',
    ['Amine, se sabe', 'Jordi Roca', 'Melchor, yo llego a menos 3']],
  ['Si respira, se puede vender',
    'Para quien convierte cualquier conversación en una oportunidad de negocio. Te vende un producto, una idea y, si te descuidas, ¡hasta la silla en la que estás sentado!',
    ['Abdel', 'Julio']],
  ['Marca registrada: edición sonora',
    'Para quien tiene una palabra o sonidito que ya es parte del mobiliario. No hace falta mirar quién habla: ¡su coletilla lo delata!',
    ['Abdel, por "tititata"', 'David, por "el d\'esto"', 'Viresh, por "good good good"']],
  ['Plantilla con patas',
    'Para quien tiene los correos tan automatizados que solo cambia el destinatario. Mismo saludo, mismo texto, misma despedida: ¡Ctrl+C y Ctrl+V son sus mejores amigos!',
    ['Jonatan, por "Permíteme saber"', 'Susana, por "Grache"', 'Abdel, por "Ala Madrid"']],
  ['El arcoíris tiene competencia',
    'Para quien tiene todo identificado, etiquetado y subrayado en todos los colores. Hasta el último subrayador, carpeta y grapadora tienen nombre, apellido y código postal.',
    ['Alejandro', 'Susana', 'Rafa']],
  ['Jekyll i Mr. Hyde',
    'Pot tenir un dia tranquil, ser la persona més agradable del món… però quan se li creua alguna cosa, treu tot el caràcter! Mai saps quina versió et trobaràs!',
    []],
  ['Millor Camuflatge',
    "Quan acaba la jornada, costa reconèixer-lo! Té un do especial per integrar-se en l'entorn de treball… i sortir-ne amb un nou look!",
    []],
  ['Putu Crack',
    "És el blanc de totes les bromes, li cau de tot i mai falla a l'hora de respondre. Potser no té pèls a la llengua, però sí molt bon humor!",
    []],
  ['Una y nos vamos… Awards',
    'El último brindis de la noche, para los que siempre dicen "una y nos vamos".',
    ['Ester', 'Imma, Cristi y Melchor', 'David', 'Jordi, Jaume, Ges y Ven']],
];

for (const [name, description, noms] of AWARDS) {
  if (name.length > 80 || description.length > 200 || noms.some((n) => n.length > 60) || noms.length > 4)
    throw new Error('Límite superado en: ' + name);
}

// Con DATABASE_URL carga en esa base de datos (Supabase); sin ella, en la base local (data/pgdata). Pararla antes si el servidor local está abierto.
const store = await createStore({ databaseUrl: process.env.DATABASE_URL || '', dataDir: dir });
const have = new Set((await store.overview()).categories.map((c) => c.name.toLowerCase()));
let added = 0;
for (const [name, description, noms] of AWARDS) {
  if (have.has(name.toLowerCase())) continue;
  const id = await store.createCategory({ name, description });
  for (const n of noms) { const i = isGroup(n) ? -1 : n.indexOf(','); await store.createNominee(id, i < 0 ? { name: n } : { name: n.slice(0, i), comment: n.slice(i + 1) }); } // "Adela, por…" -> nombre + comentario
  added++;
}
console.log(added ? `${added} premios añadidos.` : 'Todos los premios ya estaban cargados.', 'Revísalos y añade fotos en /admin.');
await store.close();
