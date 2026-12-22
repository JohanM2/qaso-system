import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
import mysql from 'mysql2/promise';
import type { Pool } from './bd.js';
import { RAIZ_PROYECTO } from './config.js';
import type { Reloj } from './tiempo.js';

export const FORMATO = 'qaso-respaldo';
export const VERSION_FORMATO = 1;
export const PATRON_ARCHIVO = /^respaldo_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json\.gz$/;

/** Tablas en orden de dependencias (las sesiones no se respaldan: son temporales). */
export const TABLAS = [
  'empresas', 'consecutivos', 'roles', 'usuarios', 'unidades', 'grupos', 'bodegas', 'usuarios_bodegas', 'productos', 'proveedores', 'traslados',
  'ordenes_compra', 'ordenes_compra_detalle', 'recepciones', 'recepciones_detalle',
  'conteos', 'conteos_detalle', 'movimientos', 'auditoria'
] as const;

interface TablaRespaldo { columnas: string[]; filas: unknown[][] }
export interface ContenidoRespaldo {
  formato: string;
  version: number;
  creado: string;
  versionEsquema: number;
  tablas: Record<string, TablaRespaldo>;
}

const aJson = (v: unknown) => (Buffer.isBuffer(v) ? { $b64: v.toString('base64') } : v);
const deJson = (v: unknown) =>
  v && typeof v === 'object' && '$b64' in (v as Record<string, unknown>) ? Buffer.from(String((v as { $b64: string }).$b64), 'base64') : v;

export const huellaArchivo = (ruta: string) => crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex');

/** Lee todas las tablas en una instantánea consistente y escribe el archivo de respaldo. */
export async function crearRespaldo(pool: Pool, carpeta: string, reloj: Reloj): Promise<{ archivo: string; ruta: string; bytes: number; huella: string; filas: number }> {
  const c = await pool.getConnection();
  const contenido: ContenidoRespaldo = { formato: FORMATO, version: VERSION_FORMATO, creado: reloj.ahora(), versionEsquema: 0, tablas: {} };
  let filas = 0;
  try {
    await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const [[v]] = await c.query<mysql.RowDataPacket[]>('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migraciones');
    contenido.versionEsquema = Number(v.v);
    for (const t of TABLAS) {
      const [datos, campos] = await c.query<mysql.RowDataPacket[]>({ sql: 'SELECT * FROM `' + t + '`', rowsAsArray: true });
      contenido.tablas[t] = { columnas: campos.map((f) => f.name), filas: (datos as unknown as unknown[][]).map((fila) => fila.map(aJson)) };
      filas += datos.length;
    }
    await c.query('COMMIT');
  } finally {
    c.release();
  }

  fs.mkdirSync(carpeta, { recursive: true });
  const archivo = 'respaldo_' + contenido.creado.replace(' ', '_').replace(/:/g, '-') + '.json.gz';
  const ruta = path.join(carpeta, archivo);
  const temporal = ruta + '.tmp';
  fs.writeFileSync(temporal, zlib.gzipSync(JSON.stringify(contenido), { level: 9 }));
  fs.renameSync(temporal, ruta);
  const huella = huellaArchivo(ruta);
  fs.writeFileSync(ruta + '.sha256', huella + '  ' + archivo + '\n');
  return { archivo, ruta, bytes: fs.statSync(ruta).size, huella, filas };
}

// ---------- Exportación de una empresa ----------
// El respaldo completo tiene los datos de todas las empresas, así que solo lo hace el operador de la
// plataforma. El ADMIN de cada empresa descarga en cambio sus propios datos: las mismas tablas, solo
// con las filas de su empresa y sin las contraseñas ni los secretos de dos pasos. Es una copia para
// consultar o llevarse sus datos; no se restaura con restaurarRespaldo.

export const FORMATO_EXPORTACION = 'qaso-exportacion-empresa';
/** Columnas que nunca salen en una exportación. */
const COLUMNAS_SECRETAS: Record<string, string[]> = { usuarios: ['hash_clave', 'totp_secreto_cifrado'] };

export async function exportarEmpresa(pool: Pool, idEmpresa: number, reloj: Reloj): Promise<{ archivo: string; datos: Buffer; huella: string; filas: number }> {
  const c = await pool.getConnection();
  const contenido = { formato: FORMATO_EXPORTACION, version: VERSION_FORMATO, creado: reloj.ahora(), versionEsquema: 0, idEmpresa, tablas: {} as Record<string, TablaRespaldo> };
  let filas = 0;
  try {
    await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    const [[v]] = await c.query<mysql.RowDataPacket[]>('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migraciones');
    contenido.versionEsquema = Number(v.v);
    for (const t of TABLAS) {
      // Los roles son comunes a todas las empresas; todas las demás tablas tienen id_empresa
      const [datos, campos] = t === 'roles'
        ? await c.query<mysql.RowDataPacket[]>({ sql: 'SELECT * FROM roles WHERE id_rol <> 4', rowsAsArray: true })
        : await c.query<mysql.RowDataPacket[]>({ sql: 'SELECT * FROM `' + t + '` WHERE id_empresa = ?', rowsAsArray: true }, [idEmpresa]);
      const ocultas = COLUMNAS_SECRETAS[t] ?? [];
      const indices = campos.map((f, i) => (ocultas.includes(f.name) ? -1 : i)).filter((i) => i >= 0);
      contenido.tablas[t] = {
        columnas: indices.map((i) => campos[i].name),
        filas: (datos as unknown as unknown[][]).map((fila) => indices.map((i) => aJson(fila[i])))
      };
      filas += datos.length;
    }
    await c.query('COMMIT');
  } finally {
    c.release();
  }
  const datos = zlib.gzipSync(JSON.stringify(contenido), { level: 9 });
  const archivo = `exportacion_empresa-${idEmpresa}_` + contenido.creado.replace(' ', '_').replace(/:/g, '-') + '.json.gz';
  return { archivo, datos, huella: crypto.createHash('sha256').update(datos).digest('hex'), filas };
}

export function listarRespaldos(carpeta: string) {
  if (!fs.existsSync(carpeta)) return [];
  return fs.readdirSync(carpeta).filter((a) => PATRON_ARCHIVO.test(a)).sort().reverse().map((archivo) => {
    const ruta = path.join(carpeta, archivo);
    const huella = fs.existsSync(ruta + '.sha256') ? fs.readFileSync(ruta + '.sha256', 'utf8').split(/\s+/)[0] : '';
    return { archivo, bytes: fs.statSync(ruta).size, huella };
  });
}

/**
 * Borra los respaldos viejos de la carpeta (y su .sha256). Conserva los de los últimos «dias» días
 * contados desde «hoy» ('AAAA-MM-DD' en la zona del negocio) y, pase lo que pase, los «minimo» más recientes:
 * si el respaldo automático deja de funcionar un tiempo, nunca se queda sin ninguno. Devuelve los borrados.
 */
export function depurarRespaldos(carpeta: string, op: { hoy: string; dias: number; minimo: number }): string[] {
  if (!Number.isInteger(op.dias) || op.dias < 1 || !Number.isInteger(op.minimo) || op.minimo < 1) {
    throw new Error('Los días y el mínimo de respaldos a conservar deben ser enteros mayores que 0.');
  }
  const [a, m, d] = op.hoy.split('-').map(Number);
  const limite = new Date(Date.UTC(a, m - 1, d - (op.dias - 1))).toISOString().slice(0, 10);
  const borrados: string[] = [];
  // listarRespaldos los da del más reciente al más antiguo (el nombre lleva la fecha y la hora)
  listarRespaldos(carpeta).forEach(({ archivo }, i) => {
    const fecha = archivo.slice('respaldo_'.length, 'respaldo_'.length + 10);
    if (i < op.minimo || fecha >= limite) return;
    const ruta = path.join(carpeta, archivo);
    fs.rmSync(ruta, { force: true });
    fs.rmSync(ruta + '.sha256', { force: true });
    borrados.push(archivo);
  });
  return borrados;
}

/** Lee y valida un archivo de respaldo (comprueba su huella si existe el archivo .sha256). */
export function leerRespaldo(ruta: string): ContenidoRespaldo {
  if (fs.existsSync(ruta + '.sha256')) {
    const esperada = fs.readFileSync(ruta + '.sha256', 'utf8').split(/\s+/)[0];
    if (esperada !== huellaArchivo(ruta)) throw new Error('El archivo de respaldo está dañado: su huella SHA-256 no coincide.');
  }
  const c = JSON.parse(zlib.gunzipSync(fs.readFileSync(ruta)).toString('utf8')) as ContenidoRespaldo;
  if (c.formato !== FORMATO || c.version !== VERSION_FORMATO) throw new Error('El archivo no es un respaldo de QASO SYSTEM compatible.');
  for (const t of Object.keys(c.tablas)) if (!(TABLAS as readonly string[]).includes(t)) throw new Error('Tabla desconocida en el respaldo: ' + t);
  return c;
}

// Herramientas de la carpeta db/ (CommonJS): crear la base y aplicar las migraciones
interface Migrador {
  prepararBase(entorno: unknown, bd: string, op: { reiniciar: boolean }): Promise<void>;
  conectar(entorno: unknown, bd: string): Promise<mysql.Connection>;
  aplicarMigraciones(c: mysql.Connection): Promise<string[]>;
  listarMigraciones(dir: string): { version: number }[];
  DIR_MIGRACIONES: string;
}
interface EntornoDb { bd: string; bdPruebas: string; bdRestauracion: string; host: string; puerto: number }
const requerir = createRequire(import.meta.url);
export const herramientasDb = () => ({
  migrar: requerir(path.join(RAIZ_PROYECTO, 'db', 'migrar.js')) as Migrador,
  entorno: (requerir(path.join(RAIZ_PROYECTO, 'db', 'entorno.js')) as { leerEntorno(): EntornoDb }).leerEntorno()
});

/**
 * Restaura un respaldo en la base indicada: la BORRA, la crea con las migraciones y carga los datos.
 * Por seguridad no restaura sobre la base de trabajo (qaso_dev) salvo con "permitirBaseDeTrabajo".
 */
export async function restaurarRespaldo(ruta: string, bdDestino: string, op: { permitirBaseDeTrabajo?: boolean } = {}) {
  const { migrar, entorno } = herramientasDb();
  if (bdDestino === entorno.bd && !op.permitirBaseDeTrabajo) {
    throw new Error(`Para restaurar sobre la base de trabajo (${entorno.bd}) use la opción --confirmar.`);
  }
  const contenido = leerRespaldo(ruta);
  const versionActual = migrar.listarMigraciones(migrar.DIR_MIGRACIONES).length;
  if (contenido.versionEsquema !== versionActual) {
    throw new Error(`El respaldo es de la versión ${contenido.versionEsquema} del esquema y el proyecto está en la ${versionActual}.`);
  }

  await migrar.prepararBase(entorno, bdDestino, { reiniciar: true });
  const c = await migrar.conectar(entorno, bdDestino);
  const cargadas: Record<string, number> = {};
  try {
    await migrar.aplicarMigraciones(c);
    await c.query('SET FOREIGN_KEY_CHECKS = 0');
    // Se vacían las tablas que traen datos de las migraciones (roles, empresa, catálogos...)
    for (const t of [...TABLAS].reverse()) await c.query('TRUNCATE TABLE `' + t + '`');
    for (const t of TABLAS) {
      const tabla = contenido.tablas[t];
      cargadas[t] = 0;
      if (!tabla || tabla.filas.length === 0) continue;
      // Las columnas del archivo deben existir en la tabla (impide inyectar nombres arbitrarios)
      const [cols] = await c.query<mysql.RowDataPacket[]>(
        'SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?', [t]);
      const validas = new Set(cols.map((x) => String(x.c)));
      for (const col of tabla.columnas) if (!validas.has(col)) throw new Error(`Columna desconocida en el respaldo: ${t}.${col}`);
      for (let i = 0; i < tabla.filas.length; i += 1000) {
        const lote = tabla.filas.slice(i, i + 1000).map((fila) => fila.map(deJson));
        await c.query('INSERT INTO ?? (??) VALUES ?', [t, tabla.columnas, lote]);
      }
      cargadas[t] = tabla.filas.length;
    }
    await c.query('SET FOREIGN_KEY_CHECKS = 1');

    // Verificación: cada tabla debe tener exactamente las filas del respaldo
    for (const t of TABLAS) {
      const [[n]] = await c.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM `' + t + '`');
      if (Number(n.n) !== (contenido.tablas[t]?.filas.length ?? 0)) throw new Error(`La tabla ${t} no quedó completa tras restaurar.`);
    }
  } finally {
    await c.end();
  }
  return { bd: bdDestino, creado: contenido.creado, tablas: cargadas, filas: Object.values(cargadas).reduce((a, b) => a + b, 0) };
}
