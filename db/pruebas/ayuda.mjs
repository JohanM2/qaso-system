// Utilidades compartidas por las pruebas del modelo de datos.
// Todas las pruebas usan la base qaso_pruebas, que se borra y se crea de nuevo: nunca tocan qaso_dev.
import mysql from 'mysql2/promise';
import migrar from '../migrar.js';
import entornoMod from '../entorno.js';

export const entorno = entornoMod.leerEntorno();
export const BD = entorno.bdPruebas;
export { migrar };

if (BD === entorno.bd) throw new Error('La base de pruebas no puede ser la misma de desarrollo.');

/**
 * Borra qaso_pruebas, aplica todas las migraciones y (opcional) carga los datos de prueba.
 * "hasta" es otra carpeta de migraciones (por ejemplo, solo las primeras) para probar una migración nueva sobre datos viejos.
 */
export async function baseNueva({ semillas = false, hasta } = {}) {
  await migrar.prepararBase(entorno, BD, { reiniciar: true });
  const c = await migrar.conectar(entorno, BD);
  await migrar.aplicarMigraciones(c, hasta ? { directorio: hasta } : undefined);
  if (semillas) await migrar.cargarSemillas(c);
  return c;
}

/** Conexión con el usuario de la aplicación (solo datos). */
export function conectarApp() {
  return mysql.createConnection({
    host: entorno.host, port: entorno.puerto, user: entorno.app.usuario, password: entorno.app.clave,
    database: BD, charset: 'utf8mb4', dateStrings: true
  });
}

export async function uno(c, sql, params) {
  const [filas] = await c.query(sql, params);
  return filas[0];
}

export async function insertar(c, sql, params) {
  const [r] = await c.query(sql, params);
  return r.insertId;
}

/**
 * Crea datos mínimos para las pruebas:
 *  - empresa 1 (la de la migración 005) con bodegas PRINCIPAL y NORTE, un usuario y dos productos;
 *  - empresa 2 con su propia bodega, unidad, grupo, usuario y un producto con el MISMO código A001.
 */
export async function datosBase(c) {
  const d = { e1: 1 };
  d.b1 = (await uno(c, "SELECT id_bodega AS id FROM bodegas WHERE id_empresa = 1 AND codigo = 'PRINCIPAL'")).id;
  d.b1n = await insertar(c, "INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (1, 'NORTE', 'Bodega norte')");
  d.uni1 = (await uno(c, "SELECT id_unidad AS id FROM unidades WHERE id_empresa = 1 AND nombre = 'Unidades'")).id;
  d.grp1 = (await uno(c, "SELECT id_grupo AS id FROM grupos WHERE id_empresa = 1 AND nombre = 'General'")).id;
  d.u1 = await insertar(c, "INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (1, 'admin.prueba', 'Admin de prueba', 1)");
  d.p1 = await insertar(c, 'INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo) VALUES (1, ?, ?, ?, ?)', ['A001', 'Producto A', d.uni1, d.grp1]);
  d.p2 = await insertar(c, 'INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo) VALUES (1, ?, ?, ?, ?)', ['A002', 'Producto sin movimientos', d.uni1, d.grp1]);

  d.e2 = await insertar(c, "INSERT INTO empresas (nombre) VALUES ('Empresa dos')");
  d.b2 = await insertar(c, "INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (?, 'PRINCIPAL', 'Bodega de la empresa dos')", [d.e2]);
  d.uni2 = await insertar(c, "INSERT INTO unidades (id_empresa, nombre) VALUES (?, 'Unidades')", [d.e2]);
  d.grp2 = await insertar(c, "INSERT INTO grupos (id_empresa, nombre) VALUES (?, 'General')", [d.e2]);
  d.u2 = await insertar(c, "INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (?, 'usuario.dos', 'Usuario empresa dos', 2)", [d.e2]);
  d.p3 = await insertar(c, 'INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo) VALUES (?, ?, ?, ?, ?)', [d.e2, 'A001', 'Producto de la empresa dos', d.uni2, d.grp2]);
  return d;
}

/** Inserta un movimiento con valores por defecto válidos; "cambios" reemplaza los que se quieran probar. */
export function movimiento(c, d, cambios = {}) {
  const m = {
    id_empresa: d.e1, id_bodega: d.b1, id_producto: d.p1, fecha: '2026-11-01', tipo: 'INGRESO',
    cantidad: 10, motivo: null, stock_resultante: 0, id_traslado: null, id_recepcion: null, id_usuario: d.u1,
    ...cambios
  };
  const columnas = Object.keys(m);
  return c.query('INSERT INTO movimientos (' + columnas.join(', ') + ') VALUES (' + columnas.map(() => '?').join(', ') + ')',
    columnas.map((k) => m[k]));
}
