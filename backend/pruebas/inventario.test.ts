// Consultas del inventario: stock, ficha, resumen, historial, análisis y CSV.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { cargarDemo, crearEntorno, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin);
  await admin.post('/api/movimientos').send({ codigo: 'P003', fecha: '2026-10-20', tipo: 'AJUSTE_NEGATIVO', cantidad: 0.5, motivo: 'Daño' });
});
afterAll(async () => { await e?.cerrar(); });

describe('Stock', () => {
  it('calcula el stock correctamente (5, 0, 8, 23) y lo ordena por nombre', async () => {
    const r = (await ver.get('/api/stock')).body.productos;
    const por = (c: string) => r.find((p: { codigo: string }) => p.codigo === c);
    expect([por('P001').cantidad, por('P002').cantidad, por('P003').cantidad, por('P004').cantidad]).toEqual([5, 0, 8, 23]);
    expect(r.map((p: { nombre: string }) => p.nombre)).toEqual([...r.map((p: { nombre: string }) => p.nombre)].sort((a, b) => a.localeCompare(b, 'es')));
    expect(Object.keys(r[0])).toEqual(['codigo', 'codigoBarras', 'nombre', 'unidad', 'grupo', 'stockMin', 'cantidad', 'activo', 'total', 'enTransito', 'porRecibir', 'estado']);
    expect(por('P002').estado).toBe('Sin Stock');
    expect(por('P003').estado).toBe('Stock Bajo');
  });
});

describe('Ficha del producto', () => {
  it('trae stock, totales, movimientos del más reciente al más antiguo y la serie para la gráfica', async () => {
    const f = (await ver.get('/api/productos/p004')).body;
    expect(f.stock).toBe(23);
    expect(f.totales).toEqual({ ingresos: 60, salidas: 37, movimientos: 6 });
    expect(f.movimientos[0]).toMatchObject({ fecha: '05/11/2026', saldo: 23, tipo: 'SALIDA', usuario: 'admin' });
    expect(f.movimientos[5].saldo).toBe(40);
    expect(f.serie).toHaveLength(6);
    expect(f.serie[0]).toEqual({ fecha: '2026-09-06', stock: 40 });
    expect(f.serie[5].stock).toBe(23);
    expect(f.hoy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('producto sin movimientos: serie vacía; inexistente: 404', async () => {
    expect((await ver.get('/api/productos/P002')).body.serie).toEqual([]);
    const r = await ver.get('/api/productos/NOEXISTE');
    expect(r.status).toBe(404);
    expect(r.body.mensaje).toBe('Ese producto no existe. Revise el código.');
  });

  it('muestra solo los últimos 15 movimientos y como máximo 200 puntos en la serie', async () => {
    await bod.post('/api/productos').send({ codigo: 'MUCHOS', nombre: 'Muchos movimientos' });
    for (let i = 0; i < 20; i++) await bod.post('/api/movimientos').send({ codigo: 'MUCHOS', fecha: '2026-11-01', tipo: 'INGRESO', cantidad: 1 });
    const f = (await ver.get('/api/productos/MUCHOS')).body;
    expect(f.movimientos).toHaveLength(15);
    expect(f.serie).toHaveLength(20);
    expect(f.totales.movimientos).toBe(20);
  });
});

describe('Resumen del panel', () => {
  it('no cuenta inactivos y usa "unidadesTotales" en lugar del antiguo "valorTotalInventario"', async () => {
    await admin.patch('/api/productos/P004/estado').send({ activo: false });
    const r = (await ver.get('/api/resumen')).body;
    expect(r).toMatchObject({ totalProductos: 4, inactivos: 1, sinStock: 1, stockBajo: 1 });
    expect(r.unidadesTotales).toBe(5 + 8 + 20);
    // 9 de la demostración + 1 ajuste + 20 de "MUCHOS"
    expect(r.totalMovimientos).toBe(30);
    expect(r).not.toHaveProperty('valorTotalInventario');
    await admin.patch('/api/productos/P004/estado').send({ activo: true });
  });
});

describe('Historial', () => {
  it('por período, del más reciente al más antiguo, con fechas dd/MM/aaaa', async () => {
    const r = (await ver.get('/api/movimientos?desde=2026-09-01&hasta=2026-09-30')).body.movimientos;
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ fecha: '20/09/2026', codigo: 'P004', tipo: 'SALIDA', cantidad: 10, usuario: 'admin' });
  });

  it('filtra por tipo y por texto, y devuelve el motivo', async () => {
    const r = (await ver.get('/api/movimientos?desde=2026-01-01&hasta=2026-12-31&tipo=AJUSTE_NEGATIVO&texto=aceite')).body.movimientos;
    expect(r).toHaveLength(1);
    expect(r[0].motivo).toBe('Daño');
  });

  it('rechaza rangos inválidos y tipos desconocidos', async () => {
    expect((await ver.get('/api/movimientos?desde=2026-12-01&hasta=2026-01-01')).status).toBe(400);
    expect((await ver.get('/api/movimientos?desde=2026-02-31&hasta=2026-03-01')).status).toBe(400);
    expect((await ver.get('/api/movimientos')).status).toBe(400);
    expect((await ver.get('/api/movimientos?desde=2026-01-01&hasta=2026-12-31&tipo=DROP')).body.mensaje).toBe('Ese tipo de movimiento no existe. Elija uno de la lista.');
  });
});

describe('Análisis del período', () => {
  it('devuelve los productos con más movimiento y el estado por grupo', async () => {
    const r = (await ver.get('/api/analisis?desde=2026-08-01&hasta=2026-11-30')).body;
    expect(r.productosConMovimiento).toBe(4);
    expect(r.top[0]).toMatchObject({ codigo: 'MUCHOS', movimientos: 20 });
    expect(r.top.find((p: { codigo: string }) => p.codigo === 'P004')).toMatchObject({ entradas: 60, salidas: 37 });
    expect(r.grupos.map((g: { grupo: string }) => g.grupo)).toEqual(['Consumibles', 'General', 'Repuestos', 'Suministros']);
    expect(r.grupos.find((g: { grupo: string }) => g.grupo === 'Consumibles')).toMatchObject({ productos: 2, stockBajo: 1, normales: 1 });
  });

  it('valida las fechas', async () => {
    expect((await ver.get('/api/analisis')).body.mensaje).toBe('Elija la fecha de inicio y la de fin.');
    expect((await ver.get('/api/analisis?desde=2026-12-01&hasta=2026-01-01')).body.mensaje).toBe('La fecha de inicio debe ser antes de la fecha de fin.');
  });
});

describe('Exportación CSV', () => {
  it('descarga un CSV con BOM, los mismos encabezados, y lo audita', async () => {
    await bod.post('/api/productos').send({ codigo: '=CMD', nombre: '-cmd|calc', unidad: '+1', grupo: '@g' });
    const r = await bod.get('/api/stock/exportacion').buffer(true);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toMatch(/attachment; filename="Inventario_PRINCIPAL_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.csv"/);
    const texto: string = r.text;
    expect(texto.charCodeAt(0)).toBe(0xfeff);
    expect(texto.split('\n')[0].slice(1)).toBe('Código,Nombre,Unidad,Grupo,Stock Mínimo,Stock Actual,Estado,Diferencia,Activo,Bodega,Stock Total Empresa,En Tránsito,Por Recibir');
    expect(texto).toContain('"\'=CMD","\'-cmd|calc","\'+1","\'@g"');
    expect(texto).toContain('"P004","Disco de corte","Unidades","Consumibles",5,23,"Normal",18,"SI"');
    expect((await e.sql("SELECT 1 FROM auditoria WHERE accion = 'Exportación de stock'")).length).toBe(1);
  });

  it('CONSULTA no puede exportar', async () => {
    expect((await ver.get('/api/stock/exportacion')).status).toBe(403);
  });
});
