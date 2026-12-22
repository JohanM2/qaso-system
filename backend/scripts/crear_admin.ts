// Crea un administrador o recupera el acceso de uno existente. Se ejecuta en el servidor.
//
//   npm run admin:crear -- --usuario=ana --nombre="Ana Pérez"
//   npm run admin:crear -- --usuario=ana --nombre="Ana Pérez" --recuperar [--quitar-dos-pasos]
//
// La contraseña se pide en pantalla sin mostrarse (o se toma de QASO_CLAVE_NUEVA, para automatizar).
import { cargarConfig } from '../src/config.js';
import { crearDependencias } from '../src/dependencias.js';
import { crearOActualizarUsuario } from '../src/herramientas.js';
import { argumentos, pedirOculto } from './consola.js';

const a = argumentos();
if (typeof a.usuario !== 'string' || typeof a.nombre !== 'string') {
  console.error('Uso: npm run admin:crear -- --usuario=nombre.usuario --nombre="Nombre completo" [--recuperar] [--quitar-dos-pasos] [--empresa=1]');
  process.exit(1);
}

let clave = process.env.QASO_CLAVE_NUEVA ?? '';
if (!clave) {
  clave = await pedirOculto('Contraseña nueva (mínimo 8 caracteres): ');
  const repetida = await pedirOculto('Repita la contraseña: ');
  if (clave !== repetida) { console.error('Las contraseñas no coinciden.'); process.exit(1); }
}

const d = crearDependencias(cargarConfig(), {});
try {
  const r = await crearOActualizarUsuario(d, {
    usuario: a.usuario, nombre: a.nombre, clave, rol: 'ADMIN',
    idEmpresa: typeof a.empresa === 'string' ? Number(a.empresa) : 1,
    recuperar: a.recuperar === true, quitarDosPasos: a['quitar-dos-pasos'] === true
  });
  console.log(r === 'creado' ? `Administrador "${a.usuario}" creado.` : `Administrador "${a.usuario}" recuperado: sus sesiones se cerraron.`);
} catch (e) {
  console.error('ERROR: ' + (e as Error).message);
  process.exitCode = 1;
} finally {
  await d.cerrar();
}
