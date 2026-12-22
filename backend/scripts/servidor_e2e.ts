import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { crearApp, type App } from '../src/app.js';
import { cargarConfig } from '../src/config.js';
import { crearOActualizarUsuario } from '../src/herramientas.js';
import { herramientasDb } from '../src/respaldo.js';
import type { Rol } from '../src/seguridad/sesiones.js';
import { cifrar } from '../src/seguridad/totp.js';

if (process.env.NODE_ENV === 'production') throw new Error('El servidor de pruebas no se ejecuta en producción.');
// Con --semillas («npm run demo») carga los 7 meses de datos de prueba de db/semillas en lugar de la
// demostración pequeña, y escucha en el puerto 3000 para usarlo con «npm run dev» del frontend. Sirve para
// revisar el panel con datos realistas sin tocar qaso_dev. Las pruebas de interfaz no lo usan.
const CON_SEMILLAS = process.argv.includes('--semillas');
const PUERTO = Number(process.env.PUERTO_E2E ?? (CON_SEMILLAS ? 3000 : 3100));
const ORIGEN_WEB = process.env.ORIGEN_E2E ?? (CON_SEMILLAS ? 'http://127.0.0.1:5173' : 'http://127.0.0.1:5174');
const { migrar, entorno } = herramientasDb();
if (entorno.bdPruebas === entorno.bd) throw new Error('La base de pruebas no puede ser la de desarrollo.');

/** Usuarios y contraseñas de prueba (los mismos de backend/pruebas/ayuda.ts). */
export const USUARIOS_E2E: [string, string, Rol, string][] = [
  ['admin', 'Administrador', 'ADMIN', 'ClaveAdmin#2026'],
  ['admin2', 'Segunda administradora', 'ADMIN', 'ClaveAdmin2#2026'],
  ['bodega1', 'Bodeguero', 'BODEGA', 'ClaveBodega#2026'],
  ['ver1', 'Consulta', 'CONSULTA', 'ClaveConsulta#2026'],
  // El operador de la plataforma (no pertenece a ninguna empresa)
  ['plataforma', 'Operador de la plataforma', 'PLATAFORMA', 'ClavePlataforma#2026'],
  // Un operador recién creado, todavía sin los dos pasos (prueba de la activación obligatoria)
  ['operador.nuevo', 'Operador nuevo', 'PLATAFORMA', 'OperadorNuevo#2026']
];

/**
 * Los dos pasos son obligatorios para PLATAFORMA. El operador «plataforma» ya los tiene activos con este
 * secreto de prueba (el mismo de backend/pruebas/ayuda.ts y frontend/e2e/ayuda.ts); las pruebas calculan su código.
 */
export const SECRETO_PLATAFORMA_E2E = 'KVKFKRCPNZQUYMLXOVYDSQKJKZDTSRLD';

/** Configuración de pruebas. Cada reinicio usa una carpeta de respaldos nueva y vacía. */
const nuevaConfig = () => cargarConfig({
  NODE_ENV: 'test', DB_NOMBRE: entorno.bdPruebas, NIVEL_REGISTRO: 'warn', ARGON2_MEMORIA_KIB: '1024', ARGON2_ITERACIONES: '1',
  LIMITE_LOGIN_IP: '100000', LIMITE_SOLICITUDES_SESION: '100000', LIMITE_GLOBAL_IP: '1000000',
  ORIGENES_PERMITIDOS: `${ORIGEN_WEB},${ORIGEN_WEB.replace('127.0.0.1', 'localhost')}`, CONFIAR_PROXY: 'loopback', COOKIE_SEGURA: 'false',
  DOCUMENTACION_API: 'false', RUTA_RESPALDOS: fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-e2e-respaldos-'))
});

let actual: App | null = null;

/** Productos de demostración: 1 con stock bajo (P001), 1 sin stock (P002) y un nombre con HTML malicioso (P003). */
async function cargarDemo(app: App['app']): Promise<void> {
  const ag = request.agent(app);
  await ag.post('/api/sesion').send({ usuario: 'admin', clave: USUARIOS_E2E[0][3] }).expect(200);
  const productos = [
    { codigo: 'P001', nombre: 'Tornillo 1/4"', unidad: 'Unidades', grupo: 'Repuestos', stockMin: 5 },
    { codigo: 'P002', nombre: 'Cinta aislante', unidad: 'Unidades', grupo: 'Consumibles', stockMin: 2 },
    { codigo: 'P003', nombre: 'Aceite <img src=x onerror="window.__xss=1"> hidráulico', unidad: 'Litros', grupo: 'Consumibles', stockMin: 1 },
    { codigo: 'P004', nombre: 'Guantes de nitrilo', unidad: 'Cajas', grupo: 'Suministros', stockMin: 4 }
  ];
  for (const p of productos) await ag.post('/api/productos').send(p).expect(201);
  const movs: [string, string, string, number, string?][] = [
    ['P001', '2026-10-01', 'INGRESO', 10], ['P001', '2026-10-05', 'SALIDA', 5],
    ['P003', '2026-10-02', 'INGRESO', 8.5, 'Proveedor <b>malicioso</b>'],
    ['P004', '2026-09-06', 'INGRESO', 40], ['P004', '2026-09-20', 'SALIDA', 10], ['P004', '2026-10-01', 'INGRESO', 20],
    ['P004', '2026-10-15', 'SALIDA', 15], ['P004', '2026-11-01', 'SALIDA', 7], ['P004', '2026-11-05', 'SALIDA', 5]
  ];
  for (const [codigo, fecha, tipo, cantidad, observaciones] of movs) {
    await ag.post('/api/movimientos').send({ codigo, fecha, tipo, cantidad, observaciones }).expect(201);
  }
  await ag.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte', direccion: 'Calle 100 # 15-20' }).expect(201);
  await ag.post('/api/bodegas').send({ codigo: 'SUR', nombre: 'Bodega sur' }).expect(201);
  // Dos proveedores ficticios, sin órdenes (las pruebas de compras las crean)
  await ag.post('/api/proveedores').send({ nombre: 'Distribuidora Andina (prueba)', nit: '900123456', contacto: 'Laura Gómez', telefono: '300 000 0001', correo: 'ventas@andina.test' }).expect(201);
  await ag.post('/api/proveedores').send({ nombre: 'Suministros del Norte (prueba)', contacto: 'Carlos Ruiz' }).expect(201);
}

async function reiniciar(): Promise<void> {
  if (actual) {
    await actual.deps.cerrar();
    fs.rmSync(actual.deps.cfg.rutaRespaldos, { recursive: true, force: true });
  }
  actual = null;
  await migrar.prepararBase(entorno, entorno.bdPruebas, { reiniciar: true });
  const c = await migrar.conectar(entorno, entorno.bdPruebas);
  try {
    await migrar.aplicarMigraciones(c);
    if (CON_SEMILLAS) await (migrar as unknown as { cargarSemillas(c: unknown): Promise<number> }).cargarSemillas(c);
  } finally { await c.end(); }
  const nueva = crearApp(nuevaConfig());
  for (const [usuario, nombre, rol, clave] of USUARIOS_E2E) await crearOActualizarUsuario(nueva.deps, { usuario, nombre, rol, clave });
  await nueva.deps.pool.query("UPDATE usuarios SET totp_secreto_cifrado = ?, totp_activo = TRUE WHERE usuario = 'plataforma'",
    [cifrar(SECRETO_PLATAFORMA_E2E, nueva.deps.cfg.totpLlave)]);
  if (!CON_SEMILLAS) await cargarDemo(nueva.app);
  actual = nueva;
}

const servidor = express();
servidor.post('/__e2e/reiniciar', async (_req, res) => {
  try { await reiniciar(); res.json({ ok: true }); } catch (e) { console.error(e); res.status(500).json({ ok: false, mensaje: String(e) }); }
});
// Varias pruebas inician sesión como «plataforma» dentro de los mismos 30 segundos, y la API rechaza un
// código ya usado (eso lo prueba el backend). Antes de escribir el código, las pruebas olvidan los pasos usados.
servidor.post('/__e2e/olvidar-codigos', (_req, res) => {
  actual?.deps.pasosTotpUsados.clear();
  res.json({ ok: true });
});
servidor.use((req, res, next) => {
  if (!actual) { res.status(503).json({ ok: false, mensaje: 'Reiniciando' }); return; }
  actual.app(req, res, next);
});

await reiniciar();
servidor.listen(PUERTO, '127.0.0.1', () => console.log(`Servidor de pruebas ${CON_SEMILLAS ? 'con los datos de prueba (semillas)' : 'E2E'} en http://127.0.0.1:${PUERTO} (base ${entorno.bdPruebas})`));
