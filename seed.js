// Carga categorías de EJEMPLO (opcional): npm run seed. Solo si la BD no tiene categorías.
// Edita los textos/nominados aquí o, mejor, hazlo todo desde /admin.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './db.js';

const dir = path.resolve(process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data'));
const store = createStore(dir);
if (store.overview().categories.length) {
  console.log('Ya hay categorías: no se toca nada.');
} else {
  const data = [
    ['El/La más puntual', 'Llega antes que el despertador', ['Nominado 1', 'Nominado 2', 'Nominado 3']],
    ['Rey/Reina del café', 'Su sangre es 60 % espresso', ['Nominado 1', 'Nominado 2', 'Nominado 3', 'Nominado 4']],
    ['Mejor anécdota de la convención', 'Lo que pasa en Cardona… se cuenta en Cardona', ['Nominado 1', 'Nominado 2', 'Nominado 3']],
  ];
  for (const [name, description, noms] of data) {
    const id = store.createCategory({ name, description });
    noms.forEach((n) => store.createNominee(id, { name: n }));
  }
  console.log('Categorías de ejemplo creadas. Edítalas en /admin.');
}
store.close();
