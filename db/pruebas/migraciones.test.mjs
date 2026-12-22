// Las migraciones crean el modelo completo, no se repiten y protegen los archivos ya aplicados.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { baseNueva, migrar, uno, BD } from './ayuda.mjs';

const TABLAS = [
  'auditoria', 'bodegas', 'consecutivos', 'conteos', 'conteos_detalle', 'empresas', 'grupos', 'movimientos', 'ordenes_compra', 'ordenes_compra_detalle',
  'productos', 'proveedores', 'recepciones', 'recepciones_detalle', 'roles', 'schema_migraciones',
  'sesiones', 'traslados', 'unidades', 'usuarios', 'usuarios_bodegas'
];

let c;
beforeAll(async () => { c = await baseNueva(); });
afterAll(async () => { await c?.end(); });

function copiarMigraciones() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-migraciones-'));
  for (const a of fs.readdirSync(migrar.DIR_MIGRACIONES)) fs.copyFileSync(path.join(migrar.DIR_MIGRACIONES, a), path.join(dir, a));
  return dir;
}

describe('Migraciones', () => {
  it('crean todas las tablas del modelo', async () => {
    const [filas] = await c.query("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY 1", [BD]);
    expect(filas.map((f) => f.t)).toEqual(TABLAS);
  });

  it('crean las vistas de stock y los disparadores de solo inserción', async () => {
    const [vistas] = await c.query('SELECT table_name AS t FROM information_schema.views WHERE table_schema = ? ORDER BY 1', [BD]);
    expect(vistas.map((v) => v.t)).toEqual(['v_compras_pendientes', 'v_stock', 'v_stock_producto', 'v_stock_transito']);
    const [disp] = await c.query('SELECT trigger_name AS t FROM information_schema.triggers WHERE trigger_schema = ? ORDER BY 1', [BD]);
    expect(disp.map((d) => d.t).sort()).toEqual([
      'aud_sin_delete', 'aud_sin_update', 'cnt_numero', 'cnt_sin_delete', 'cnt_valida_cambio', 'cntd_valida_borrado', 'cntd_valida_cambio',
      'emp_sin_delete', 'emp_valida_cambio',
      'mov_sin_delete', 'mov_sin_update', 'mov_valida_conteo', 'mov_valida_recepcion', 'mov_valida_traslado',
      'oc_numero', 'oc_origen_fijo', 'oc_sin_delete', 'oc_valida_cambio', 'ocd_valida_borrado', 'ocd_valida_cambio',
      'rec_numero', 'rec_sin_delete', 'rec_sin_update', 'rec_valida', 'recd_sin_delete', 'recd_sin_update', 'recd_valida',
      'tra_numero', 'tra_sin_delete', 'tra_valida_cambio', 'usr_valida_cambio'
    ]);
  });

  it('el ingreso de una recepción se valida después del de traslados, y el ajuste de un conteo al final', async () => {
    const [filas] = await c.query(
      "SELECT trigger_name AS t FROM information_schema.triggers WHERE trigger_schema = ? AND event_object_table = 'movimientos' AND action_timing = 'BEFORE' AND event_manipulation = 'INSERT' ORDER BY action_order", [BD]);
    expect(filas.map((f) => f.t)).toEqual(['mov_valida_traslado', 'mov_valida_recepcion', 'mov_valida_conteo']);
  });

  it('quedan registradas las 11 migraciones con su huella', async () => {
    const [filas] = await c.query('SELECT version, archivo, huella FROM schema_migraciones ORDER BY version');
    expect(filas.map((f) => f.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    filas.forEach((f) => expect(f.huella).toMatch(/^[0-9a-f]{64}$/));
  });

  it('ejecutarlas otra vez no repite nada', async () => {
    expect(await migrar.aplicarMigraciones(c)).toEqual([]);
  });

  it('se detienen si alguien modificó una migración ya aplicada', async () => {
    const dir = copiarMigraciones();
    fs.appendFileSync(path.join(dir, '002_catalogo.sql'), '\n-- cambio posterior\n');
    await expect(migrar.aplicarMigraciones(c, { directorio: dir })).rejects.toThrow(/002_catalogo\.sql ya se aplicó y su contenido cambió/);
  });

  it('rechazan numeraciones con huecos o nombres inválidos', () => {
    const dir = copiarMigraciones();
    fs.renameSync(path.join(dir, '005_datos_iniciales.sql'), path.join(dir, '007_datos_iniciales.sql'));
    expect(() => migrar.listarMigraciones(dir)).toThrow(/sin huecos/);
    const dir2 = copiarMigraciones();
    fs.writeFileSync(path.join(dir2, '008 Nueva Migracion.sql'), 'SELECT 1;');
    expect(() => migrar.listarMigraciones(dir2)).toThrow(/Nombre de migración inválido/);
  });

  it('todas las tablas usan InnoDB y utf8mb4_0900_ai_ci', async () => {
    const [filas] = await c.query('SELECT table_name AS t, engine AS engine, table_collation AS col FROM information_schema.tables WHERE table_schema = ? AND table_type = \'BASE TABLE\'', [BD]);
    filas.forEach((f) => {
      expect(f.engine, f.t).toBe('InnoDB');
      expect(f.col, f.t).toBe('utf8mb4_0900_ai_ci');
    });
  });

  it('solo permiten preparar las bases definidas en .env', async () => {
    await expect(migrar.prepararBase({ bd: 'qaso_dev', bdPruebas: 'qaso_pruebas' }, 'mysql', { reiniciar: true })).rejects.toThrow(/Base no permitida/);
  });
});

describe('Producción', () => {
  const prod = { produccion: true, bd: 'qaso', bdPruebas: 'qaso_pruebas', bdRestauracion: 'qaso_restauracion' };

  it('nunca borran la base principal por un descuido (--reiniciar o una restauración)', async () => {
    await expect(migrar.prepararBase(prod, 'qaso', { reiniciar: true })).rejects.toThrow(/En producción no se borra la base qaso/);
    expect(() => migrar.revisarBorrado(prod, 'qaso', {})).toThrow(/QASO_BORRAR_BASE_PRODUCCION=qaso/);
    // La confirmación debe ser el nombre exacto de la base
    expect(() => migrar.revisarBorrado(prod, 'qaso', { QASO_BORRAR_BASE_PRODUCCION: 'si' })).toThrow(/no se borra/);
    expect(() => migrar.revisarBorrado(prod, 'qaso', { QASO_BORRAR_BASE_PRODUCCION: 'qaso_dev' })).toThrow(/no se borra/);
  });

  it('con la confirmación explícita (recuperación de desastre) sí lo permiten', () => {
    expect(() => migrar.revisarBorrado(prod, 'qaso', { QASO_BORRAR_BASE_PRODUCCION: 'qaso' })).not.toThrow();
  });

  it('la base de restauración sí se puede reiniciar (ensayo de restauración de los respaldos)', () => {
    expect(() => migrar.revisarBorrado(prod, 'qaso_restauracion', {})).not.toThrow();
  });

  it('fuera de producción todo sigue igual', () => {
    expect(() => migrar.revisarBorrado({ ...prod, produccion: false }, 'qaso', {})).not.toThrow();
  });

  it('las sentencias de configuración crean solo lo de QASO, desde localhost, con las claves escapadas', async () => {
    const { sentencias } = (await import('../servidor/configurar_servidor.js')).default;
    const e = { ...prod, migrador: { usuario: 'qaso_migrador', clave: "a'b\\c" }, app: { usuario: 'qaso_aplicacion', clave: 'Clave123' } };
    const s = sentencias(e);
    expect(s).toContain('CREATE DATABASE IF NOT EXISTS `qaso` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
    expect(s).not.toContain('CREATE DATABASE IF NOT EXISTS `qaso_pruebas` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
    // Una comilla o una barra en la clave no rompen la sentencia
    expect(s).toContain("CREATE USER IF NOT EXISTS 'qaso_migrador'@'localhost' IDENTIFIED BY 'a\\'b\\\\c'");
    expect(s).toContain("GRANT SELECT, INSERT, UPDATE, DELETE ON `qaso`.* TO 'qaso_aplicacion'@'localhost'");
    expect(s).toContain("GRANT ALL PRIVILEGES ON `qaso_restauracion`.* TO 'qaso_migrador'@'localhost'");
    expect(s.at(-1)).toBe('SET PERSIST log_bin_trust_function_creators = 1');
    // Todas las cuentas son solo desde localhost
    expect(s.filter((x) => /@'%'/.test(x))).toEqual([]);
  });

  it('con --sql la salida es solo SQL, lista para «mysql» (ningún mensaje más)', async () => {
    const { execFileSync } = await import('node:child_process');
    const path = await import('node:path');
    const salida = execFileSync(process.execPath, [path.join(import.meta.dirname, '..', 'servidor', 'configurar_servidor.js'), '--sql'], {
      env: { ...process.env, NODE_ENV: 'production', DB_NOMBRE: 'qaso', DB_MIGRADOR_CLAVE: 'clave1', DB_APP_CLAVE: 'clave2', DB_APP_USUARIO: 'qaso_aplicacion' },
      encoding: 'utf8'
    });
    const lineas = salida.trim().split('\n');
    expect(lineas.length).toBe(11);
    for (const l of lineas) expect(l).toMatch(/^(CREATE|ALTER|GRANT|SET) .*;$/);
  });

  it('se niegan a configurar con nombres inválidos, sin claves o con el mismo usuario para los dos', async () => {
    const { sentencias } = (await import('../servidor/configurar_servidor.js')).default;
    const base = { ...prod, migrador: { usuario: 'qaso_migrador', clave: 'x' }, app: { usuario: 'qaso_aplicacion', clave: 'y' } };
    expect(() => sentencias({ ...base, bd: 'qaso`; DROP' })).toThrow(/Nombre no permitido/);
    expect(() => sentencias({ ...base, app: { usuario: 'qaso_aplicacion', clave: '' } })).toThrow(/Faltan/);
    expect(() => sentencias({ ...base, app: { usuario: 'qaso_migrador', clave: 'y' } })).toThrow(/distintos/);
  });

  it('el servidor de producción no crea la base de pruebas', async () => {
    const { basesDe } = (await import('../servidor/configurar_servidor.js')).default;
    expect(basesDe(prod)).toEqual(['qaso', 'qaso_restauracion']);
    expect(basesDe({ ...prod, produccion: false })).toEqual(['qaso', 'qaso_pruebas', 'qaso_restauracion']);
  });
});

describe('Datos iniciales (migración 005)', () => {
  it('cargan los 3 roles (y la migración 008 agrega PLATAFORMA)', async () => {
    const [filas] = await c.query('SELECT id_rol, nombre FROM roles ORDER BY id_rol');
    expect(filas).toEqual([{ id_rol: 1, nombre: 'ADMIN' }, { id_rol: 2, nombre: 'BODEGA' }, { id_rol: 3, nombre: 'CONSULTA' }, { id_rol: 4, nombre: 'PLATAFORMA' }]);
  });

  it('crean la empresa principal con su bodega PRINCIPAL', async () => {
    expect((await uno(c, 'SELECT nombre FROM empresas WHERE id_empresa = 1')).nombre).toBe('Empresa principal');
    expect((await uno(c, "SELECT COUNT(*) AS n FROM bodegas WHERE id_empresa = 1 AND codigo = 'PRINCIPAL'")).n).toBe(1);
  });

  it('cargan las 14 unidades y los 11 grupos predeterminados, con tildes correctas', async () => {
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM unidades WHERE id_empresa = 1')).n).toBe(14);
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM grupos WHERE id_empresa = 1')).n).toBe(11);
    expect((await uno(c, "SELECT nombre FROM unidades WHERE nombre LIKE 'Metros C%bicos'")).nombre).toBe('Metros Cúbicos');
    expect((await uno(c, "SELECT nombre FROM grupos WHERE nombre LIKE 'Qu%micos'")).nombre).toBe('Químicos');
  });
});

// Va al final: vuelve a crear qaso_pruebas.
describe('Migración 006 sobre una base que ya tenía datos', () => {
  it('los usuarios BODEGA que ya existían quedan asignados a la bodega PRINCIPAL', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-hasta-005-'));
    for (const a of fs.readdirSync(migrar.DIR_MIGRACIONES).filter((x) => x < '006')) fs.copyFileSync(path.join(migrar.DIR_MIGRACIONES, a), path.join(dir, a));
    const c2 = await baseNueva({ hasta: dir });
    try {
      await c2.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (1, 'bodeguero.viejo', 'Bodeguero', 2), (1, 'consulta.vieja', 'Consulta', 3)");
      expect(await migrar.aplicarMigraciones(c2)).toEqual(['006_bodegas_traslados.sql', '007_compras_reglas.sql', '008_varias_empresas.sql', '009_codigos_conteos.sql', '010_reposicion.sql', '011_vista_stock_producto.sql']);
      const [filas] = await c2.query('SELECT u.usuario, b.codigo FROM usuarios_bodegas ub JOIN usuarios u ON u.id_usuario = ub.id_usuario JOIN bodegas b ON b.id_bodega = ub.id_bodega');
      expect(filas).toEqual([{ usuario: 'bodeguero.viejo', codigo: 'PRINCIPAL' }]);
    } finally {
      await c2.end();
    }
  });
});

// Va al final: vuelve a crear qaso_pruebas.
describe('Migración 007 sobre una base que ya tenía órdenes de compra', () => {
  it('completa quién envió (o anuló) cada orden que ya existía', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-hasta-006-'));
    for (const a of fs.readdirSync(migrar.DIR_MIGRACIONES).filter((x) => x < '007')) fs.copyFileSync(path.join(migrar.DIR_MIGRACIONES, a), path.join(dir, a));
    const c2 = await baseNueva({ hasta: dir });
    try {
      await c2.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (1, 'comprador.viejo', 'Comprador', 1)");
      await c2.query("INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor viejo')");
      await c2.query(
        "INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, estado, id_usuario, creado_en) " +
        "SELECT 1, n.numero, p.id_proveedor, b.id_bodega, '2026-10-01', n.estado, u.id_usuario, '2026-10-01 08:00:00' " +
        "FROM (SELECT 1 AS numero, 'BORRADOR' AS estado UNION ALL SELECT 2, 'ENVIADA' UNION ALL SELECT 3, 'RECIBIDA' UNION ALL SELECT 4, 'ANULADA') n " +
        "JOIN proveedores p JOIN bodegas b ON b.codigo = 'PRINCIPAL' JOIN usuarios u ON u.usuario = 'comprador.viejo'");
      expect(await migrar.aplicarMigraciones(c2)).toEqual(['007_compras_reglas.sql', '008_varias_empresas.sql', '009_codigos_conteos.sql', '010_reposicion.sql', '011_vista_stock_producto.sql']);
      const [filas] = await c2.query(
        'SELECT o.numero, o.estado, ue.usuario AS envia, o.enviado_en, ua.usuario AS anula, o.motivo_anulacion AS motivo FROM ordenes_compra o ' +
        'LEFT JOIN usuarios ue ON ue.id_usuario = o.id_usuario_envia LEFT JOIN usuarios ua ON ua.id_usuario = o.id_usuario_anula ORDER BY o.numero');
      expect(filas).toEqual([
        { numero: 1, estado: 'BORRADOR', envia: null, enviado_en: null, anula: null, motivo: null },
        { numero: 2, estado: 'ENVIADA', envia: 'comprador.viejo', enviado_en: '2026-10-01 08:00:00', anula: null, motivo: null },
        { numero: 3, estado: 'RECIBIDA', envia: 'comprador.viejo', enviado_en: '2026-10-01 08:00:00', anula: null, motivo: null },
        { numero: 4, estado: 'ANULADA', envia: null, enviado_en: null, anula: 'comprador.viejo', motivo: 'Anulada antes de la migración 007' }
      ]);
    } finally {
      await c2.end();
    }
  });
});

// Va al final: vuelve a crear qaso_pruebas.
describe('Migración 008 sobre una base que ya tenía traslados y recepciones', () => {
  it('conservan el número que se veía (aunque haya huecos) y los nuevos siguen el consecutivo de su empresa', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-hasta-007-'));
    for (const a of fs.readdirSync(migrar.DIR_MIGRACIONES).filter((x) => x < '008')) fs.copyFileSync(path.join(migrar.DIR_MIGRACIONES, a), path.join(dir, a));
    const c2 = await baseNueva({ hasta: dir });
    try {
      const u = (await c2.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (1, 'admin.viejo', 'Admin', 1)"))[0].insertId;
      const [[b]] = await c2.query("SELECT id_bodega AS id FROM bodegas WHERE codigo = 'PRINCIPAL'");
      const b2 = (await c2.query("INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (1, 'NORTE', 'Norte')"))[0].insertId;
      const prv = (await c2.query("INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor viejo')"))[0].insertId;
      // Ids 1 y 5: el hueco es el de una transacción que se deshizo
      for (const id of [1, 5]) {
        await c2.query("INSERT INTO traslados (id_traslado, id_empresa, id_bodega_origen, id_bodega_destino, fecha, id_usuario) VALUES (?, 1, ?, ?, '2026-11-01', ?)", [id, b.id, b2, u]);
        await c2.query("INSERT INTO recepciones (id_recepcion, id_empresa, id_proveedor, id_bodega, fecha, id_usuario) VALUES (?, 1, ?, ?, '2026-11-01', ?)", [id, prv, b.id, u]);
      }
      // Uno recibido: su disparador impide cambiarlo, y aun así la migración le pone el número
      await c2.query("UPDATE traslados SET estado = 'RECIBIDO', recibido_en = '2026-11-02 08:00:00', id_usuario_recibe = ? WHERE id_traslado = 1", [u]);

      expect(await migrar.aplicarMigraciones(c2)).toEqual(['008_varias_empresas.sql', '009_codigos_conteos.sql', '010_reposicion.sql', '011_vista_stock_producto.sql']);
      const [tra] = await c2.query('SELECT id_traslado AS id, numero FROM traslados ORDER BY 1');
      const [rec] = await c2.query('SELECT id_recepcion AS id, numero FROM recepciones ORDER BY 1');
      expect(tra).toEqual([{ id: 1, numero: 1 }, { id: 5, numero: 5 }]);
      expect(rec).toEqual([{ id: 1, numero: 1 }, { id: 5, numero: 5 }]);

      expect((await c2.query("SELECT documento, ultimo FROM consecutivos ORDER BY documento"))[0])
        .toEqual([{ documento: 'TRASLADO', ultimo: 5 }, { documento: 'RECEPCION', ultimo: 5 }]);
      await c2.query("INSERT INTO traslados (id_empresa, id_bodega_origen, id_bodega_destino, fecha, id_usuario) VALUES (1, ?, ?, '2026-11-03', ?)", [b.id, b2, u]);
      expect((await c2.query('SELECT MAX(numero) AS n FROM traslados'))[0][0].n).toBe(6);
      await expect(c2.query("UPDATE traslados SET estado = 'ANULADO' WHERE id_traslado = 1")).rejects.toThrow(/no se puede modificar/);
    } finally {
      await c2.end();
    }
  });
});
