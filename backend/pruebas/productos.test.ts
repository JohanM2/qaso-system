import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { SQL_STOCK_POR_BODEGA } from '../src/modulos/productos.js';
import { cargarDemo, crearEntorno, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin);
});
afterAll(async () => { await e?.cerrar(); });

describe('Registrar productos', () => {
  it('BODEGA crea un producto activo; el código se guarda en mayúsculas', async () => {
    const r = await bod.post('/api/productos').send({ codigo: 'p005', nombre: 'Cinta', unidad: 'Unidades', grupo: 'General', stockMin: 2 });
    expect(r.status).toBe(201);
    expect(r.body.mensaje).toBe('Listo: producto creado.');
    const [p] = await e.sql<{ codigo: string; activo: number }>("SELECT codigo, activo FROM productos WHERE codigo = 'P005'");
    expect(p).toEqual({ codigo: 'P005', activo: 1 });
  });

  it('rechaza un código repetido (sin importar mayúsculas)', async () => {
    const r = await bod.post('/api/productos').send({ codigo: 'P005', nombre: 'Otra cinta' });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('Ya hay un producto con ese código. Use otro código o busque el que ya existe.');
  });

  it('si la unidad o el grupo no existen, los crea en el catálogo', async () => {
    await bod.post('/api/productos').send({ codigo: 'NUEVO-1', nombre: 'Producto nuevo', unidad: 'Galones', grupo: 'Pinturas', stockMin: 3 });
    const l = (await ver.get('/api/listas')).body;
    expect(l.unidades).toContain('Galones');
    expect(l.grupos).toContain('Pinturas');
    expect(l.motivos).toHaveLength(7);
  });

  it('sin unidad ni grupo usa "Unidades" y "General"', async () => {
    await bod.post('/api/productos').send({ codigo: 'SIMPLE', nombre: 'Simple' });
    expect((await ver.get('/api/productos/SIMPLE')).body.producto).toMatchObject({ unidad: 'Unidades', grupo: 'General', stockMin: 0 });
  });

  it('el stock mínimo admite decimales', async () => {
    await bod.post('/api/productos').send({ codigo: 'KG-1', nombre: 'Harina', unidad: 'Kilogramos', grupo: 'Materia Prima', stockMin: '2.5' });
    expect((await ver.get('/api/productos/KG-1')).body.producto.stockMin).toBe(2.5);
  });

  it.each([
    [{ nombre: 'Sin código' }, /Escriba el código y el nombre/],
    [{ codigo: 'X' }, /Escriba el código y el nombre/],
    [{ codigo: 'X'.repeat(41), nombre: 'Largo' }, /máximo 40/],
    [{ codigo: 'X2', nombre: 'A' }, /al menos 2 letras/],
    [{ codigo: 'X2', nombre: 'N'.repeat(101) }, /máximo 100/],
    [{ codigo: 'X2', nombre: 'Nombre', unidad: 'U'.repeat(41) }, /unidad es muy larga/],
    [{ codigo: 'X2', nombre: 'Nombre', grupo: 'G'.repeat(61) }, /grupo es muy largo/],
    [{ codigo: 'X2', nombre: 'Nombre', stockMin: 1e15 }, /stock mínimo es demasiado grande/]
  ])('valida los datos (%#)', async (datos, mensaje) => {
    const r = await bod.post('/api/productos').send(datos);
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toMatch(mensaje);
  });

  it('CONSULTA no puede registrar productos', async () => {
    expect((await ver.post('/api/productos').send({ codigo: 'X9', nombre: 'Nombre' })).status).toBe(403);
  });

  it('textos con forma de fórmula se guardan literalmente', async () => {
    await bod.post('/api/productos').send({ codigo: '=HYPERLINK("x")', nombre: '=IMPORTXML("http:evil","a")', unidad: '+1', grupo: '@g', stockMin: 1 });
    const r = await ver.get('/api/productos/' + encodeURIComponent('=HYPERLINK("X")'));
    expect(r.body.producto).toMatchObject({ codigo: '=HYPERLINK("X")', nombre: '=IMPORTXML("http:evil","a")', unidad: '+1', grupo: '@g' });
  });
});

describe('Editar, inactivar y reactivar', () => {
  it('BODEGA y CONSULTA no pueden editar ni inactivar', async () => {
    expect((await bod.put('/api/productos/P001').send({ nombre: 'X', unidad: 'U', grupo: 'G' })).status).toBe(403);
    expect((await bod.patch('/api/productos/P001/estado').send({ activo: false })).status).toBe(403);
    expect((await ver.patch('/api/productos/P001/estado').send({ activo: false })).status).toBe(403);
    expect((await e.http().put('/api/productos/P001').send({})).status).toBe(401);
  });

  it('valida nombre corto y producto inexistente', async () => {
    expect((await admin.put('/api/productos/P001').send({ nombre: 'T', unidad: 'Unidades', grupo: 'Repuestos', stockMin: 3 })).status).toBe(400);
    expect((await admin.put('/api/productos/ZZZ').send({ nombre: 'Algo', unidad: 'Unidades', grupo: 'Repuestos' })).status).toBe(404);
    expect((await admin.put('/api/productos/P001').send({ nombre: 'Algo', unidad: '', grupo: 'Repuestos' })).body.mensaje).toMatch(/Elija la unidad y el grupo/);
  });

  it('ADMIN edita: cambia nombre, unidad, grupo y mínimo, y conserva código, stock y fecha', async () => {
    const antes = (await ver.get('/api/productos/P001')).body;
    const r = await admin.put('/api/productos/p001').send({ nombre: 'Tornillo 1/4" zincado', unidad: 'Cajas', grupo: 'General', stockMin: 3 });
    expect(r.body.mensaje).toBe('Listo: se guardaron los cambios del producto.');
    const despues = (await ver.get('/api/productos/P001')).body;
    expect(despues.producto).toMatchObject({ codigo: 'P001', nombre: 'Tornillo 1/4" zincado', unidad: 'Cajas', grupo: 'General', stockMin: 3, creado: antes.producto.creado });
    expect(despues.stock).toBe(5);
    const [a] = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Producto editado' ORDER BY id_evento DESC LIMIT 1");
    expect(a.detalle).toBe('nombre: Tornillo 1/4" → Tornillo 1/4" zincado; unidad: Unidades → Cajas; grupo: Repuestos → General; stock mínimo: 2 → 3');
  });

  it('inactivar conserva el stock y el historial; el producto no acepta movimientos', async () => {
    expect((await admin.patch('/api/productos/P004/estado').send({ activo: false })).body.mensaje).toBe('Listo: el producto quedó desactivado. No se borra nada de su historia.');
    const stock = (await ver.get('/api/stock')).body.productos;
    expect(stock.find((p: { codigo: string }) => p.codigo === 'P004')).toMatchObject({ activo: false, cantidad: 23, estado: 'Inactivo' });
    expect((await bod.post('/api/movimientos').send({ codigo: 'P004', fecha: '2026-11-10', tipo: 'INGRESO', cantidad: 5 })).body.mensaje).toMatch(/inactivo/);
    expect((await ver.get('/api/productos/P004')).body.movimientos).toHaveLength(6);
  });

  it('el autocompletado y la búsqueda no ofrecen productos inactivos', async () => {
    const sug = (await bod.get('/api/productos/sugerencias?codigo=p0')).body.productos.map((p: { codigo: string }) => p.codigo);
    expect(sug).toEqual(['P001', 'P002', 'P003', 'P005']);
    expect((await ver.get('/api/productos?texto=disco')).body.productos).toHaveLength(0);
    expect((await ver.get('/api/productos?texto=aceite')).body.productos).toHaveLength(1);
  });

  it('reactivar permite volver a registrar movimientos', async () => {
    expect((await admin.patch('/api/productos/P004/estado').send({ activo: true })).body.mensaje).toBe('Listo: el producto está activo otra vez.');
    expect((await bod.post('/api/movimientos').send({ codigo: 'P004', fecha: '2026-11-10', tipo: 'SALIDA', cantidad: 3, observaciones: 'rápida' })).status).toBe(201);
    expect((await ver.get('/api/productos/P004')).body.stock).toBe(20);
    const acciones = (await e.sql<{ accion: string }>("SELECT accion FROM auditoria WHERE objeto = 'P004'")).map((x) => x.accion);
    expect(acciones).toEqual(expect.arrayContaining(['Producto inactivado', 'Producto reactivado']));
  });

  it('inactivar un producto inexistente da 404, y el cuerpo debe traer "activo" booleano', async () => {
    expect((await admin.patch('/api/productos/NADA/estado').send({ activo: false })).status).toBe(404);
    expect((await admin.patch('/api/productos/P001/estado').send({ activo: 'NO' })).status).toBe(400);
  });
});

describe('Búsqueda y autocompletado', () => {
  it('busca por código, nombre o grupo, con el stock', async () => {
    const r = (await ver.get('/api/productos?texto=consum')).body.productos;
    expect(r.map((p: { codigo: string }) => p.codigo).sort()).toEqual(['P003', 'P004']);
    expect(Object.keys(r[0]).sort()).toEqual(['cantidad', 'codigo', 'codigoBarras', 'grupo', 'nombre', 'stockMin', 'unidad']);
  });

  it('el comodín % se busca como texto, no trae todo', async () => {
    expect((await ver.get('/api/productos?texto=%25')).body.productos).toHaveLength(0);
    expect((await ver.get('/api/productos?texto=')).body.productos).toHaveLength(0);
  });

  it('el autocompletado por código devuelve como máximo 10; desde la búsqueda fácil (2026-12-07) también es para CONSULTA', async () => {
    for (let i = 10; i < 22; i++) await bod.post('/api/productos').send({ codigo: 'PRB-' + i, nombre: 'Producto ' + i });
    expect((await bod.get('/api/productos/sugerencias?codigo=prb-')).body.productos).toHaveLength(10);
    expect((await bod.get('/api/productos/sugerencias')).body.productos).toHaveLength(0);
    expect((await ver.get('/api/productos/sugerencias?codigo=p')).status).toBe(200);
  });
});

describe('Rendimiento de la ficha (pruebas de carga, 2026-12-01)', () => {
  it('el stock por bodega suma solo los movimientos del producto, no los de todas las empresas, y da lo mismo que la vista', async () => {
    const [p] = await e.sql<{ id_producto: number }>("SELECT id_producto FROM productos WHERE id_empresa = 1 AND codigo = 'P004'");
    const [plan] = await e.sql<Record<string, string>>('EXPLAIN FORMAT=TREE ' + SQL_STOCK_POR_BODEGA, [1, p.id_producto, 1]);
    const texto = Object.values(plan)[0];
    expect(texto).toMatch(/ix_mov_producto \(id_empresa=1, id_producto=\d+/);
    expect(texto).not.toMatch(/(Table|Index) scan on m\b/);
    const directo = await e.sql(SQL_STOCK_POR_BODEGA, [1, p.id_producto, 1]);
    const conVista = await e.sql('SELECT b.codigo, b.nombre, b.activo, s.stock FROM bodegas b LEFT JOIN v_stock s ON s.id_bodega = b.id_bodega ' +
      'AND s.id_producto = ? WHERE b.id_empresa = ? AND (b.activo = TRUE OR s.stock <> 0) ORDER BY b.codigo', [p.id_producto, 1]);
    expect(directo).toEqual(conVista);
    expect(directo.length).toBeGreaterThan(0);
  });
});
