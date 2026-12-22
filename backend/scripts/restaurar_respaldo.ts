// Restaura un respaldo en una base de datos (la borra y la crea de nuevo con las migraciones).
//
//   npm run respaldo:restaurar -- --archivo=almacen/respaldos/respaldo_....json.gz --bd=qaso_restauracion
//   (para restaurar sobre la base de trabajo qaso_dev hay que agregar --confirmar)
import path from 'node:path';
import { RAIZ_BACKEND } from '../src/config.js';
import { restaurarRespaldo } from '../src/respaldo.js';
import { argumentos } from './consola.js';

const a = argumentos();
if (typeof a.archivo !== 'string' || typeof a.bd !== 'string') {
  console.error('Uso: npm run respaldo:restaurar -- --archivo=ruta/respaldo.json.gz --bd=qaso_restauracion [--confirmar]');
  process.exit(1);
}
try {
  const r = await restaurarRespaldo(path.resolve(RAIZ_BACKEND, a.archivo), a.bd, { permitirBaseDeTrabajo: a.confirmar === true });
  console.log(`Respaldo del ${r.creado} restaurado en ${r.bd}: ${r.filas} filas.`);
  for (const [t, n] of Object.entries(r.tablas)) console.log(`  ${t.padEnd(24)} ${n}`);
} catch (e) {
  console.error('ERROR: ' + (e as Error).message);
  process.exitCode = 1;
}
