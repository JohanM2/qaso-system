import { AUD } from '../src/auditoria.js';
import { cargarConfig } from '../src/config.js';
import { crearDependencias } from '../src/dependencias.js';
import { crearRespaldo, depurarRespaldos } from '../src/respaldo.js';
import { argumentos } from './consola.js';

const a = argumentos();
const entero = (v: string | true | undefined, def: number) => (typeof v === 'string' ? Number(v) : def);
const dias = entero(a['conservar-dias'], 30);
const minimo = entero(a.minimo, 7);

const d = crearDependencias(cargarConfig(), {});
try {
  const r = await crearRespaldo(d.pool, d.cfg.rutaRespaldos, d.reloj);
  await d.auditor.registrar({ idEmpresa: null, usuario: '(respaldo automático)', rol: '', ip: 'local' }, AUD.RESPALDO, r.archivo,
    `${r.filas} filas · ${r.bytes} bytes · SHA-256 ${r.huella.slice(0, 16)}… · desde la consola del servidor`);
  console.log(`Respaldo creado: ${r.ruta} (${r.filas} filas, ${r.bytes} bytes, SHA-256 ${r.huella}).`);
  const borrados = depurarRespaldos(d.cfg.rutaRespaldos, { hoy: d.reloj.hoy(), dias, minimo });
  console.log(borrados.length
    ? `Respaldos de hace más de ${dias} días borrados: ${borrados.join(', ')}.`
    : `No hay respaldos de hace más de ${dias} días para borrar (se conservan al menos ${minimo}).`);
} catch (e) {
  console.error('ERROR: ' + (e as Error).message);
  process.exitCode = 1;
} finally {
  await d.cerrar();
}
