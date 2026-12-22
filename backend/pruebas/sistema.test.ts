// Auditoría, salud, verificación, integridad, respaldo y su restauración.
import fs from 'node:fs';
import path from 'node:path';
import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { restaurarRespaldo } from '../src/respaldo.js';
import { crearEntorno, entorno, migrar, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, plat: TestAgent;
beforeAll(async () => {
  e = await crearEntorno({ semillas: true });
  [admin, bod, plat] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('plataforma')]);
});
afterAll(async () => { await e?.cerrar(); });

describe('Consulta de auditoría', () => {
  it('ADMIN ve los eventos más recientes primero, con la lista de acciones', async () => {
    await admin.patch('/api/productos/P003/estado').send({ activo: false });
    await admin.patch('/api/productos/P003/estado').send({ activo: true });
    const r = (await admin.get('/api/auditoria')).body;
    expect(r.filas[0]).toMatchObject({ accion: 'Producto reactivado', objeto: 'P003', usuario: 'admin', rol: 'ADMIN', ip: '127.0.0.1' });
    expect(r.filas[0].fecha).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(r.acciones).toContain('Ajuste de inventario');
    expect(r.acciones).toHaveLength(52);
    expect(r.acciones).toContain('Parámetros del pedido sugerido editados');
    expect(r.acciones).toContain('Mercancía recibida');
  });

  it('filtra por acción, usuario (comodines literales) y fechas, y tolera entradas raras', async () => {
    expect((await admin.get('/api/auditoria?accion=Producto%20inactivado')).body.filas).toHaveLength(1);
    expect((await admin.get('/api/auditoria?usuario=BODEGA')).body.filas.every((f: { usuario: string }) => f.usuario === 'bodega1')).toBe(true);
    expect((await admin.get('/api/auditoria?usuario=_')).body.filas).toHaveLength(0);
    expect((await admin.get('/api/auditoria?desde=2020-01-01&hasta=2020-12-31')).body.filas).toHaveLength(0);
    const raro = await admin.get('/api/auditoria').query({ desde: "x'); DROP TABLE auditoria;--", accion: "' OR 1=1 --" });
    expect(raro.status).toBe(200);
    expect(raro.body.filas).toHaveLength(0);
  });

  it('muestra como máximo 300 eventos e indica si hay más', async () => {
    for (let i = 0; i < 310; i++) await e.sql("INSERT INTO auditoria (id_empresa, usuario, accion) VALUES (1, 'relleno', 'Inicio de sesión')");
    const r = (await admin.get('/api/auditoria')).body;
    expect(r.filas).toHaveLength(300);
    expect(r.hayMas).toBe(true);
  });

  it('solo ADMIN puede verla', async () => {
    expect((await bod.get('/api/auditoria')).status).toBe(403);
  });
});

describe('Salud y verificación', () => {
  it('GET /api/salud responde sin sesión y sin revelar versiones', async () => {
    const r = await e.http().get('/api/salud');
    expect(r.body).toEqual({ ok: true, estado: 'en servicio' });
  });

  it('verificar el sistema no altera los datos y vuelve a cargar catálogos si faltan', async () => {
    const r = await admin.post('/api/sistema/verificacion');
    expect(r.body.mensaje).toMatch(/^Todo bien/);
    expect((await admin.get('/api/stock')).body.productos).toHaveLength(30);
    // Una empresa nueva sin catálogos, con su bodega y un administrador (misma contraseña que admin2)
    await e.sql("INSERT INTO empresas (nombre) VALUES ('Empresa vacía')");
    const [{ id }] = await e.sql<{ id: number }>("SELECT id_empresa AS id FROM empresas WHERE nombre = 'Empresa vacía'");
    await e.sql("INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (?, 'PRINCIPAL', 'Bodega')", [id]);
    await e.sql("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol, hash_clave) SELECT ?, 'admin.vacia', 'Admin', 1, hash_clave FROM usuarios WHERE usuario = 'admin2'", [id]);
    const { CLAVES } = await import('./ayuda.js');
    const otro = e.http();
    await otro.post('/api/sesion').send({ usuario: 'admin.vacia', clave: CLAVES.admin2 });
    expect((await otro.get('/api/listas')).body.unidades).toHaveLength(0);
    await otro.post('/api/sistema/verificacion');
    const listas = (await otro.get('/api/listas')).body;
    expect(listas.unidades).toHaveLength(14);
    expect(listas.grupos).toHaveLength(11);
  });
});

async function avisosDeFecha(): Promise<string[]> {
  const [{ n }] = await e.sql<{ n: number }>(
    "SELECT COUNT(*) AS n FROM ordenes_compra WHERE id_empresa = 1 AND estado IN ('ENVIADA','PARCIAL') AND fecha_esperada < ?", [e.deps.reloj.hoy()]);
  const atrasadas = Number(n);
  if (atrasadas === 0) return [];
  return [atrasadas === 1 ? 'Hay 1 orden de compra atrasada: ya pasó su fecha de entrega y falta mercancía. Llame al proveedor.'
    : `Hay ${atrasadas} órdenes de compra atrasadas: ya pasó su fecha de entrega y falta mercancía. Llame a los proveedores.`];
}

describe('Integridad', () => {
  it('sin errores con los datos de prueba; solo avisa las órdenes que ya se atrasaron (según la fecha de hoy)', async () => {
    expect((await admin.get('/api/sistema/integridad')).body).toEqual({ ok: true, errores: [], avisos: await avisosDeFecha() });
  });

  it('avisa si hay menos de 2 administradores activos o usuarios activos sin contraseña', async () => {
    await e.sql("UPDATE usuarios SET activo = FALSE WHERE usuario = 'admin2'");
    await e.sql("UPDATE usuarios SET activo = TRUE WHERE usuario = 'datos.prueba'");
    const r = (await admin.get('/api/sistema/integridad')).body;
    expect(r.avisos).toEqual(expect.arrayContaining([
      'Solo hay 1 administrador activo. Cree otro en Usuarios: se recomiendan al menos 2.',
      'Hay 1 usuario activo sin contraseña: no podrá entrar. Póngale una en Usuarios.'
    ]));
    await e.sql("UPDATE usuarios SET activo = TRUE WHERE usuario = 'admin2'");
    await e.sql("UPDATE usuarios SET activo = FALSE WHERE usuario = 'datos.prueba'");
  });

  it('detecta un saldo registrado que no cuadra con el stock calculado', async () => {
    await e.sql("INSERT INTO movimientos (id_empresa, id_bodega, id_producto, fecha, tipo, cantidad, stock_resultante, id_usuario) " +
      "SELECT 1, b.id_bodega, p.id_producto, '2026-11-28', 'INGRESO', 1, 999, u.id_usuario FROM bodegas b, usuarios u, productos p " +
      "WHERE b.codigo = 'PRINCIPAL' AND b.id_empresa = 1 AND u.usuario = 'admin' AND p.codigo = 'P010' AND p.id_empresa = 1");
    const r = (await admin.get('/api/sistema/integridad')).body;
    expect(r.avisos).toEqual(['El último movimiento de P010 guardó un saldo distinto del stock de hoy. Revise su historia en la ficha.',
      ...await avisosDeFecha()]);
  });
});

describe('Respaldo y restauración', () => {
  let archivo = '';

  it('el respaldo completo tiene los datos de todas las empresas: solo lo hace el operador de la plataforma', async () => {
    expect((await admin.post('/api/respaldos')).status).toBe(403);
    expect((await admin.get('/api/respaldos')).status).toBe(403);
  });

  it('crea un respaldo comprimido con su huella SHA-256 y lo audita', async () => {
    const r = await plat.post('/api/respaldos');
    expect(r.status).toBe(201);
    expect(r.body.archivo).toMatch(/^respaldo_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json\.gz$/);
    expect(r.body.huella).toMatch(/^[0-9a-f]{64}$/);
    expect(r.body.filas).toBeGreaterThan(5000);
    archivo = r.body.archivo;
    expect(fs.existsSync(path.join(e.cfg.rutaRespaldos, archivo + '.sha256'))).toBe(true);
    expect((await e.sql("SELECT 1 FROM auditoria WHERE accion = 'Respaldo creado'")).length).toBe(1);
  });

  it('no permite dos respaldos seguidos en menos de un minuto', async () => {
    expect((await plat.post('/api/respaldos')).status).toBe(429);
  });

  it('lista y descarga el respaldo; rechaza nombres que intenten salir de la carpeta', async () => {
    const lista = (await plat.get('/api/respaldos')).body.respaldos;
    expect(lista[0]).toMatchObject({ archivo });
    const r = await plat.get('/api/respaldos/' + archivo).buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (c: Buffer) => partes.push(c));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });
    expect(r.status).toBe(200);
    expect((r.body as Buffer).subarray(0, 2).toString('hex')).toBe('1f8b');
    for (const malo of ['..%2F..%2F.env', 'respaldo_2026-01-01_00-00-00.json.gz', 'otro.txt']) {
      expect((await plat.get('/api/respaldos/' + malo)).status).toBe(404);
    }
    expect((await bod.get('/api/respaldos')).status).toBe(403);
  });

  it('se restaura en otra base y los datos quedan idénticos (prueba de restauración)', async () => {
    const r = await restaurarRespaldo(path.join(e.cfg.rutaRespaldos, archivo), entorno.bdRestauracion);
    expect(r.filas).toBeGreaterThan(5000);
    const c = await migrar.conectar(entorno, entorno.bdRestauracion);
    try {
      // (la auditoría no se compara en vivo: después del respaldo se siguieron registrando eventos)
      for (const t of ['usuarios', 'productos', 'movimientos', 'ordenes_compra', 'recepciones_detalle', 'traslados', 'proveedores', 'consecutivos']) {
        const [[a]] = await e.deps.pool.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM `' + t + '`');
        const [[b]] = await c.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM `' + t + '`');
        expect(Number(b.n), t).toBe(Number(a.n));
      }
      const sumaStock = 'SELECT SHA2(GROUP_CONCAT(CONCAT(id_producto, ":", id_bodega, ":", stock) ORDER BY id_producto, id_bodega), 256) AS h FROM v_stock';
      const [[sa]] = await e.deps.pool.query<mysql.RowDataPacket[]>(sumaStock);
      const [[sb]] = await c.query<mysql.RowDataPacket[]>(sumaStock);
      expect(sb.h).toBe(sa.h);
      const [[ha]] = await e.deps.pool.query<mysql.RowDataPacket[]>("SELECT hash_clave FROM usuarios WHERE usuario = 'admin'");
      const [[hb]] = await c.query<mysql.RowDataPacket[]>("SELECT hash_clave FROM usuarios WHERE usuario = 'admin'");
      expect(hb.hash_clave).toBe(ha.hash_clave);
      // La auditoría restaurada sigue siendo de solo inserción
      await expect(c.query('DELETE FROM auditoria')).rejects.toThrow(/no se puede borrar/);
    } finally {
      await c.end();
    }
  });

  it('detecta un respaldo dañado y no restaura sobre la base de trabajo sin confirmar', async () => {
    const ruta = path.join(e.cfg.rutaRespaldos, archivo);
    await expect(restaurarRespaldo(ruta, entorno.bd)).rejects.toThrow(/--confirmar/);
    const copia = ruta.replace('.json.gz', '_copia.json.gz');
    fs.copyFileSync(ruta, copia);
    fs.copyFileSync(ruta + '.sha256', copia + '.sha256');
    const datos = fs.readFileSync(copia);
    datos[datos.length - 10] ^= 0xff;
    fs.writeFileSync(copia, datos);
    await expect(restaurarRespaldo(copia, entorno.bdRestauracion)).rejects.toThrow(/dañado/);
  });
});
