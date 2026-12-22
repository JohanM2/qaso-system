// Crea (o actualiza) los usuarios de prueba para desarrollo, con las contraseñas de .env:
//   admin.dev y admin2.dev (ADMIN), bodega.dev (BODEGA) y consulta.dev (CONSULTA) en la empresa principal,
//   plataforma.dev (PLATAFORMA), el operador que administra las empresas, y
//   admin.papeleria y admin2.papeleria (ADMIN) en la segunda empresa de demostración.
// Solo funciona fuera de producción.
import { cargarConfig, RUTA_ENV } from '../src/config.js';
import { consultarUno } from '../src/bd.js';
import { crearDependencias } from '../src/dependencias.js';
import { crearOActualizarUsuario } from '../src/herramientas.js';
import type { Rol } from '../src/seguridad/sesiones.js';
import dotenv from 'dotenv';
import fs from 'node:fs';

const cfg = cargarConfig();
if (cfg.produccion) { console.error('Este comando no se ejecuta en producción.'); process.exit(1); }
const env = dotenv.parse(fs.readFileSync(RUTA_ENV));

const USUARIOS: [string, string, Rol, string][] = [
  ['admin.dev', 'Administrador de prueba', 'ADMIN', 'DEV_CLAVE_ADMIN'],
  ['admin2.dev', 'Segundo administrador de prueba', 'ADMIN', 'DEV_CLAVE_ADMIN2'],
  ['bodega.dev', 'Bodeguero de prueba', 'BODEGA', 'DEV_CLAVE_BODEGA'],
  ['consulta.dev', 'Consulta de prueba', 'CONSULTA', 'DEV_CLAVE_CONSULTA'],
  ['plataforma.dev', 'Operador de la plataforma (prueba)', 'PLATAFORMA', 'DEV_CLAVE_PLATAFORMA']
];

/** Administradores de la segunda empresa de demostración (la cargan las semillas de db/). */
const EMPRESA_DEMO = 'Papelería La Demostración (prueba)';
const USUARIOS_EMPRESA_DEMO: [string, string, Rol, string][] = [
  ['admin.papeleria', 'Administradora de la papelería (prueba)', 'ADMIN', 'DEV_CLAVE_ADMIN'],
  ['admin2.papeleria', 'Segundo administrador de la papelería (prueba)', 'ADMIN', 'DEV_CLAVE_ADMIN2']
];

const d = crearDependencias(cfg, {});
try {
  for (const [usuario, nombre, rol, variable] of USUARIOS) {
    const clave = env[variable];
    if (!clave) throw new Error(`Falta ${variable} en .env`);
    const r = await crearOActualizarUsuario(d, { usuario, nombre, clave, rol, recuperar: true });
    console.log(`${usuario} (${rol}): ${r}. Contraseña: variable ${variable} de .env`);
  }
  const demo = await consultarUno<{ id: number }>(d.pool, 'SELECT id_empresa AS id FROM empresas WHERE nombre = ?', [EMPRESA_DEMO]);
  if (!demo) {
    console.log(`No existe la empresa "${EMPRESA_DEMO}" (se crea con las semillas de db/); se omiten sus usuarios.`);
  } else {
    for (const [usuario, nombre, rol, variable] of USUARIOS_EMPRESA_DEMO) {
      const r = await crearOActualizarUsuario(d, { usuario, nombre, clave: env[variable], rol, idEmpresa: demo.id, recuperar: true });
      console.log(`${usuario} (${rol} de ${EMPRESA_DEMO}): ${r}. Contraseña: variable ${variable} de .env`);
    }
  }
} catch (e) {
  console.error('ERROR: ' + (e as Error).message);
  process.exitCode = 1;
} finally {
  await d.cerrar();
}
