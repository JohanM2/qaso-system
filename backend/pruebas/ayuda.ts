// Utilidades de las pruebas: base qaso_pruebas recién migrada, aplicación con un reloj que se puede
// adelantar, usuarios de prueba y agentes HTTP que conservan la cookie de sesión.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent.js';
import { crearApp, type App } from '../src/app.js';
import { cargarConfig, type Config } from '../src/config.js';
import { crearOActualizarUsuario } from '../src/herramientas.js';
import { herramientasDb } from '../src/respaldo.js';
import type { Rol } from '../src/seguridad/sesiones.js';
import { cifrar, codigoDelPaso, pasoActual } from '../src/seguridad/totp.js';

export const { migrar, entorno } = herramientasDb();
export const BD_PRUEBAS = entorno.bdPruebas;
if (BD_PRUEBAS === entorno.bd) throw new Error('La base de pruebas no puede ser la de desarrollo.');

/** Contraseñas de prueba (solo existen en qaso_pruebas, que se borra en cada archivo). */
export const CLAVES: Record<string, string> = {
  admin: 'ClaveAdmin#2026',
  admin2: 'ClaveAdmin2#2026',
  bodega1: 'ClaveBodega#2026',
  ver1: 'ClaveConsulta#2026',
  plataforma: 'ClavePlataforma#2026'
};
export const USUARIOS: [string, string, Rol][] = [
  ['admin', 'Administrador', 'ADMIN'],
  ['admin2', 'Segunda administradora', 'ADMIN'],
  ['bodega1', 'Bodeguero', 'BODEGA'],
  ['ver1', 'Consulta', 'CONSULTA'],
  // El operador de la plataforma (no pertenece a ninguna empresa)
  ['plataforma', 'Operador de la plataforma', 'PLATAFORMA']
];

/**
 * Para el rol PLATAFORMA los dos pasos son obligatorios, así que el operador de prueba ya los tiene
 * activos con este secreto de prueba (solo existe en qaso_pruebas). Las pruebas calculan su código.
 */
export const SECRETO_PLATAFORMA = 'KVKFKRCPNZQUYMLXOVYDSQKJKZDTSRLD';

/** Deja activa la verificación en dos pasos de un usuario con un secreto conocido (solo en las pruebas). */
export async function activarDosPasos(a: App, usuario: string, secreto: string): Promise<void> {
  await a.deps.pool.query('UPDATE usuarios SET totp_secreto_cifrado = ?, totp_activo = TRUE WHERE usuario = ?',
    [cifrar(secreto, a.deps.cfg.totpLlave), usuario]);
}

export function configPruebas(cambios: Record<string, string> = {}): Config {
  return cargarConfig({
    NODE_ENV: 'test',
    DB_NOMBRE: BD_PRUEBAS,
    NIVEL_REGISTRO: 'silent',
    ARGON2_MEMORIA_KIB: '1024',
    ARGON2_ITERACIONES: '1',
    LIMITE_LOGIN_IP: '100000',
    LIMITE_SOLICITUDES_SESION: '100000',
    LIMITE_GLOBAL_IP: '100000',
    // En producción, 300 ms (config.ts); owasp.test.ts lo prueba con ese valor
    ESPERA_MINIMA_FALLO_MS: '0',
    ORIGENES_PERMITIDOS: 'http://localhost:5173',
    CONFIAR_PROXY: 'loopback',
    COOKIE_SEGURA: 'false',
    DOCUMENTACION_API: 'true',
    RUTA_RESPALDOS: fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-respaldos-')),
    ...cambios
  });
}

/** Borra qaso_pruebas y aplica todas las migraciones (opcionalmente con los datos de prueba). */
export async function baseNueva(semillas = false): Promise<void> {
  await migrar.prepararBase(entorno, BD_PRUEBAS, { reiniciar: true });
  const c = await migrar.conectar(entorno, BD_PRUEBAS);
  try {
    await migrar.aplicarMigraciones(c);
    if (semillas) await (migrar as unknown as { cargarSemillas(c: unknown): Promise<number> }).cargarSemillas(c);
  } finally {
    await c.end();
  }
}

export interface Entorno extends App {
  cfg: Config;
  /** Adelanta el reloj de la aplicación (para probar expiraciones). */
  avanzar(ms: number): void;
  /** Agente HTTP con la sesión iniciada del usuario (o sin sesión si no se indica). */
  agente(usuario?: string, ip?: string): Promise<TestAgent>;
  http(): TestAgent;
  sql<T = Record<string, unknown>>(consulta: string, params?: unknown[]): Promise<T[]>;
  cerrar(): Promise<void>;
}

export async function crearEntorno(op: { semillas?: boolean; cambios?: Record<string, string>; usuarios?: boolean } = {}): Promise<Entorno> {
  await baseNueva(op.semillas);
  const cfg = configPruebas(op.cambios);
  let desplazamiento = 0;
  const a = crearApp(cfg, { ahoraMs: () => Date.now() + desplazamiento });
  if (op.usuarios !== false) {
    for (const [usuario, nombre, rol] of USUARIOS) await crearOActualizarUsuario(a.deps, { usuario, nombre, clave: CLAVES[usuario], rol });
    await activarDosPasos(a, 'plataforma', SECRETO_PLATAFORMA);
  }
  const e: Entorno = {
    ...a,
    cfg,
    avanzar: (ms) => { desplazamiento += ms; },
    http: () => request.agent(a.app),
    async agente(usuario, ip = '127.0.0.1') {
      const ag = request.agent(a.app);
      if (usuario) {
        const r = await ag.post('/api/sesion').set('X-Forwarded-For', ip).send({ usuario, clave: CLAVES[usuario] });
        if (r.status !== 200) throw new Error(`No se pudo iniciar sesión como ${usuario}: ${r.status} ${JSON.stringify(r.body)}`);
        if (r.body.verificacionPendiente && usuario === 'plataforma') {
          // Varias sesiones del operador dentro de los mismos 30 segundos usarían el mismo código, que la API
          // rechaza por repetido (eso se prueba en dos_pasos.test.ts); aquí se olvida el último paso usado.
          const [f] = await e.sql<{ id_usuario: number }>('SELECT id_usuario FROM usuarios WHERE usuario = ?', [usuario]);
          a.deps.pasosTotpUsados.delete(f.id_usuario);
          const codigo = codigoDelPaso(SECRETO_PLATAFORMA, pasoActual(a.deps.reloj.ahoraMs()));
          const v = await ag.post('/api/sesion/verificacion').set('X-Forwarded-For', ip).send({ codigo });
          if (v.status !== 200) throw new Error(`No se pudo verificar el código de ${usuario}: ${v.status} ${JSON.stringify(v.body)}`);
        }
      }
      return ag;
    },
    async sql(consulta, params = []) {
      const [filas] = await a.deps.pool.query(consulta, params);
      return filas as never;
    },
    cerrar: () => a.deps.cerrar()
  };
  return e;
}

export async function cargarDemo(admin: TestAgent): Promise<void> {
  const productos = [
    { codigo: 'P001', nombre: 'Tornillo 1/4"', unidad: 'Unidades', grupo: 'Repuestos', stockMin: 2 },
    { codigo: 'P002', nombre: 'Guantes de nitrilo', unidad: 'Cajas', grupo: 'Suministros', stockMin: 1 },
    { codigo: 'P003', nombre: 'Aceite hidráulico', unidad: 'Litros', grupo: 'Consumibles', stockMin: 10 },
    { codigo: 'P004', nombre: 'Disco de corte', unidad: 'Unidades', grupo: 'Consumibles', stockMin: 5 }
  ];
  for (const p of productos) expectOk(await admin.post('/api/productos').send(p), 201);
  const movs = [
    ['P001', '2026-10-01', 'INGRESO', 10], ['P001', '2026-10-05', 'SALIDA', 5],
    ['P003', '2026-10-02', 'INGRESO', 8.5],
    ['P004', '2026-09-06', 'INGRESO', 40], ['P004', '2026-09-20', 'SALIDA', 10], ['P004', '2026-10-01', 'INGRESO', 20],
    ['P004', '2026-10-15', 'SALIDA', 15], ['P004', '2026-11-01', 'SALIDA', 7], ['P004', '2026-11-05', 'SALIDA', 5]
  ] as const;
  for (const [codigo, fecha, tipo, cantidad] of movs) expectOk(await admin.post('/api/movimientos').send({ codigo, fecha, tipo, cantidad }), 201);
}

export function expectOk(r: request.Response, estado = 200): request.Response {
  if (r.status !== estado) throw new Error(`Se esperaba ${estado} y llegó ${r.status}: ${JSON.stringify(r.body)}`);
  return r;
}
