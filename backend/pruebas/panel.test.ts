import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { clasificarAbc, cubetas, diasInventario, inicioCubeta, porcentaje, resolverPeriodo, rotacion, sumarDias } from '../src/modulos/panel.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
let H = '';
const dia = (n: number) => sumarDias(H, n);
const TRES_DIAS = 3 * 86_400_000;

beforeAll(async () => {
  e = await crearEntorno();
  let adm = await e.agente('admin');
  const H0 = e.deps.reloj.hoy();
  H = sumarDias(H0, 3);

  // ---- Primera parte: todo con fecha hasta H-3 (el hoy real) ----
  const productos = [
    ['A001', 'Alfa', 'G1', 5], ['B001', 'Beta', 'G1', 0], ['C001', 'Gamma', 'G2', 100],
    ['Q001', 'Quieto', 'G2', 0], ['D001', 'Delta', 'G3', 0], ['E001', 'Épsilon', 'G3', 0]
  ] as const;
  for (const [codigo, nombre, grupo, stockMin] of productos) {
    expectOk(await adm.post('/api/productos').send({ codigo, nombre, unidad: 'Unidades', grupo, stockMin }), 201);
  }
  expectOk(await adm.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  const prv = expectOk(await adm.post('/api/proveedores').send({ nombre: 'Proveedor del panel' }), 201).body.id;
  const compra = async (fecha: string, codigo: string, cantidad: number, costo: number) =>
    expectOk(await adm.post('/api/recepciones').send({ proveedor: prv, bodega: 'PRINCIPAL', fecha, lineas: [{ codigo, cantidad, costo }] }), 201);
  const mov = async (fecha: string, codigo: string, tipo: string, cantidad: number, motivo?: string) =>
    expectOk(await adm.post('/api/movimientos').send({ codigo, fecha, tipo, cantidad, motivo }), 201);

  await compra(dia(-100), 'Q001', 10, 7);
  await compra(dia(-25), 'A001', 100, 10);
  await compra(dia(-15), 'A001', 100, 20);
  await mov(dia(-12), 'A001', 'SALIDA', 40);
  await compra(dia(-8), 'B001', 50, 4);
  await mov(dia(-5), 'A001', 'SALIDA', 30);
  await mov(dia(-4), 'C001', 'INGRESO', 10);
  await mov(dia(-3), 'A001', 'AJUSTE_NEGATIVO', 5, 'Daño');
  await mov(dia(-3), 'C001', 'SALIDA', 4);
  // Dos órdenes enviadas hoy (H-3): OC-000001 espera para H-1; OC-000002 para H-3
  expectOk(await adm.post('/api/ordenes-compra').send({ proveedor: prv, bodega: 'PRINCIPAL', fechaEsperada: dia(-1), lineas: [{ codigo: 'D001', cantidad: 10, costo: 5 }] }), 201);
  expectOk(await adm.post('/api/ordenes-compra').send({ proveedor: prv, bodega: 'PRINCIPAL', fechaEsperada: dia(-3),
    lineas: [{ codigo: 'D001', cantidad: 10, costo: 5 }, { codigo: 'E001', cantidad: 10, costo: 3 }] }), 201);
  expectOk(await adm.post('/api/ordenes-compra/OC-000001/envio'));
  expectOk(await adm.post('/api/ordenes-compra/OC-000002/envio'));

  // ---- Pasan tres días: ahora hoy es H ----
  e.avanzar(TRES_DIAS);
  adm = await e.agente('admin');
  await mov(dia(-2), 'A001', 'SALIDA', 20);
  // OC-000001 llega completa en H-2, antes de lo esperado (1 día después del envío)
  expectOk(await adm.post('/api/recepciones').send({ orden: 'OC-000001', fecha: dia(-2), lineas: [{ codigo: 'D001', cantidad: 10 }] }), 201);
  await mov(dia(-1), 'B001', 'SALIDA', 48);
  await mov(dia(-1), 'B001', 'AJUSTE_NEGATIVO', 1, 'Corrección de registro');
  // Un traslado no es entrada ni salida: solo cambia 5 de A001 de bodega
  expectOk(await adm.post('/api/traslados').send({ origen: 'PRINCIPAL', destino: 'NORTE', fecha: dia(-1), lineas: [{ codigo: 'A001', cantidad: 5 }] }), 201);
  expectOk(await adm.post('/api/traslados/T-000001/recepcion'));
  // OC-000002 llega incompleta en H (3 días después del envío) y se cierra: no fue a tiempo ni completa
  expectOk(await adm.post('/api/recepciones').send({ orden: 'OC-000002', fecha: H, lineas: [{ codigo: 'D001', cantidad: 10 }, { codigo: 'E001', cantidad: 4 }] }), 201);
  expectOk(await adm.post('/api/ordenes-compra/OC-000002/cierre').send({ motivo: 'El resto no llegará' }));
  // Conteo físico en PRINCIPAL: A001 coincide (100) y Q001 no (9 contra 10)
  expectOk(await adm.post('/api/conteos').send({ bodega: 'PRINCIPAL' }), 201);
  expectOk(await adm.post('/api/conteos/CF-000001/lecturas').send({ valor: 'A001', cantidad: 100 }));
  expectOk(await adm.post('/api/conteos/CF-000001/lecturas').send({ valor: 'Q001', cantidad: 9 }));
  expectOk(await adm.post('/api/conteos/CF-000001/aplicacion').send({}));

  admin = adm;
  [bod, ver] = await Promise.all([e.agente('bodega1'), e.agente('ver1')]);
});
afterAll(async () => { await e?.cerrar(); });

const panel = async (ag: TestAgent, consulta: Record<string, string> = {}) =>
  expectOk(await ag.get('/api/panel').query({ desde: dia(-9), hasta: H, ...consulta })).body;

describe('Indicadores de cantidades (todos los roles)', () => {
  it('entradas, salidas y mermas de los dos períodos; los traslados y los ajustes que no son pérdidas no cuentan', async () => {
    const r = await panel(ver, { bodega: 'TODAS' });
    expect(r.periodo).toEqual({ desde: dia(-9), hasta: H, dias: 10, anteriorDesde: dia(-19), anteriorHasta: dia(-10), agrupacion: 'dia' });
    // Entradas: B001 50 + C001 10 + D001 10 + 10 + E001 4 = 84; antes: A001 100
    expect(r.indicadores.entradas).toEqual({ actual: 84, anterior: 100 });
    // Salidas: A001 30 + 20, B001 48, C001 4 = 102; antes: A001 40
    expect(r.indicadores.salidas).toEqual({ actual: 102, anterior: 40 });
    // Mermas: solo el daño de A001 (la corrección de B001 y el ajuste del conteo no son pérdidas)
    expect(r.indicadores.mermas).toEqual({ actual: 5, anterior: 0 });
    expect(r.mermasPorMotivo).toEqual([{ motivo: 'Daño', unidades: 5 }, { motivo: 'Vencimiento', unidades: 0 }, { motivo: 'Pérdida o robo', unidades: 0 }]);
  });

  it('productos por agotarse y mercancía quieta', async () => {
    const r = await panel(ver, { bodega: 'TODAS' });
    // B001: le queda 1 y salen 4,8 por día → 0,2 días. A001: 105 ÷ 5 por día = 21 días. C001: 6 ÷ 0,4 = 15 días
    expect(r.indicadores.porAgotarse).toEqual({ actual: 1, anterior: 0 });
    // Q001 tiene stock desde H-100 y nunca ha salido; A001 entró hace menos de 90 días
    expect(r.indicadores.sinSalidas).toEqual({ actual: 1, anterior: 1 });
    expect(r.topSalidas).toEqual([
      { codigo: 'A001', nombre: 'Alfa', unidad: 'Unidades', activo: true, cantidad: 50, stock: 105, cobertura: 21 },
      { codigo: 'B001', nombre: 'Beta', unidad: 'Unidades', activo: true, cantidad: 48, stock: 1, cobertura: 0.2 },
      { codigo: 'C001', nombre: 'Gamma', unidad: 'Unidades', activo: true, cantidad: 4, stock: 6, cobertura: 15 }
    ]);
  });

  it('exactitud del inventario con los conteos aplicados (1 de 2 productos coincidió)', async () => {
    const r = await panel(ver, { bodega: 'TODAS' });
    expect(r.indicadores.exactitud).toEqual({ actual: 50, anterior: null });
    expect(r.indicadores.conteosAplicados).toEqual({ actual: 1, anterior: 0 });
    expect(r.indicadores.productosContados).toEqual({ actual: 2, anterior: 0 });
  });

  it('cumplimiento de proveedores: órdenes a tiempo y completas (OTIF), líneas completas y días de entrega', async () => {
    const r = await panel(ver, { bodega: 'TODAS' });
    expect(r.indicadores.ordenesTerminadas).toEqual({ actual: 2, anterior: 0 });
    expect(r.indicadores.otif).toEqual({ actual: 50, anterior: null });          // solo OC-000001
    expect(r.indicadores.lineasCompletas).toEqual({ actual: 66.7, anterior: null }); // 2 de 3 líneas
    expect(r.indicadores.diasEntrega).toEqual({ actual: 2, anterior: null });     // (1 + 3) ÷ 2
  });

  it('serie por día con todos los días del período, aunque no tengan movimientos', async () => {
    const r = await panel(ver, { bodega: 'TODAS' });
    expect(r.serie.map((b: { inicio: string }) => b.inicio)).toEqual(Array.from({ length: 10 }, (_, i) => dia(i - 9)));
    const de = (n: number) => r.serie.find((b: { inicio: string }) => b.inicio === dia(n));
    expect(de(-8)).toEqual({ inicio: dia(-8), entradas: 50, salidas: 0 });
    expect(de(-2)).toEqual({ inicio: dia(-2), entradas: 10, salidas: 20 });
    expect(de(0)).toEqual({ inicio: H, entradas: 14, salidas: 0 });
    expect(de(-6)).toEqual({ inicio: dia(-6), entradas: 0, salidas: 0 });
    expect(r.serie.reduce((s: number, b: { salidas: number }) => s + b.salidas, 0)).toBe(102);
  });

  it('estado actual por grupo, con el total de la empresa', async () => {
    const r = await panel(bod);
    expect(r.grupos).toEqual([
      { grupo: 'G1', normales: 2, stockBajo: 0, sinStock: 0 },
      { grupo: 'G2', normales: 1, stockBajo: 1, sinStock: 0 },
      { grupo: 'G3', normales: 2, stockBajo: 0, sinStock: 0 }
    ]);
  });

  it('BODEGA y CONSULTA no reciben ningún valor en pesos', async () => {
    for (const ag of [bod, ver]) {
      const r = await panel(ag, { bodega: 'TODAS' });
      expect(r.verValores).toBe(false);
      expect(JSON.stringify(r)).not.toMatch(/"valor|"abc"|costo/i);
    }
  });
});

describe('Valores en pesos (solo ADMIN)', () => {
  it('valor del inventario con el costo promedio ponderado, en las dos fechas de corte', async () => {
    const r = await panel(admin, { bodega: 'TODAS' });
    expect(r.verValores).toBe(true);
    // H: A001 105 × 15 + B001 1 × 4 + C001 6 × 0 + Q001 9 × 7 + D001 20 × 5 + E001 4 × 3 = 1.754
    // H-10: A001 160 × 15 + Q001 10 × 7 = 2.470
    expect(r.valores.inventario).toEqual({ actual: 1754, anterior: 2470 });
    expect(r.valores.productosSinCosto).toBe(1); // C001
    // Cada entrada vale su propio costo: B001 50 × 4 + D001 20 × 5 + E001 4 × 3 = 312 (C001 no tiene costo);
    // antes: la compra de A001 en H-15, 100 × $20 = 2.000
    expect(r.valores.entradas).toEqual({ actual: 312, anterior: 2000 });
    expect(r.valores.costoSalidas).toEqual({ actual: 942, anterior: 600 });
    expect(r.valores.mermas).toEqual({ actual: 75, anterior: 0 });
    expect(r.valores.sinSalidas).toEqual({ actual: 63, anterior: 70 });
  });

  it('rotación = costo de las salidas ÷ inventario promedio; días de inventario = días ÷ rotación', async () => {
    const r = await panel(admin, { bodega: 'TODAS' });
    // Actual: 942 ÷ ((2.470 + 1.754) ÷ 2) = 0,446 → 22,4 días. Anterior: 600 ÷ ((1.070 + 2.470) ÷ 2) = 0,339 → 29,5 días
    expect(r.valores.rotacion).toEqual({ actual: 0.45, anterior: 0.34 });
    expect(r.valores.diasInventario).toEqual({ actual: 22.4, anterior: 29.5 });
  });

  it('clasificación ABC por el valor de las salidas, valor por bodega y por grupo', async () => {
    const r = await panel(admin, { bodega: 'TODAS' });
    expect(r.abc.productos).toEqual([
      { codigo: 'A001', nombre: 'Alfa', unidad: 'Unidades', cantidad: 50, valor: 750, porcentaje: 79.6, acumulado: 79.6, clase: 'A' },
      { codigo: 'B001', nombre: 'Beta', unidad: 'Unidades', cantidad: 48, valor: 192, porcentaje: 20.4, acumulado: 100, clase: 'A' }
    ]);
    expect(r.abc.sinCosto).toBe(1);
    expect(r.abc.resumen[0]).toEqual({ clase: 'A', productos: 2, valor: 942, porcentaje: 100 });
    expect(r.valorPorBodega).toEqual([{ codigo: 'NORTE', nombre: 'Bodega norte', valor: 75 }, { codigo: 'PRINCIPAL', nombre: 'Bodega principal', valor: 1679 }]);
    expect(r.valorPorGrupo).toEqual([{ grupo: 'G1', valor: 1579 }, { grupo: 'G3', valor: 112 }, { grupo: 'G2', valor: 63 }]);
    expect(r.topSalidas[0].valor).toBe(750);
    expect(r.serie.find((b: { inicio: string }) => b.inicio === H)).toMatchObject({ valorEntradas: 62, valorSalidas: 0 });
    expect(r.mermasPorMotivo[0]).toEqual({ motivo: 'Daño', unidades: 5, valor: 75 });
  });
});

describe('Bodegas y período', () => {
  it('sin bodega usa la predeterminada; una bodega solo cuenta lo suyo', async () => {
    const principal = await panel(admin);
    expect(principal.bodega).toBe('PRINCIPAL');
    expect(principal.valores.inventario.actual).toBe(1679);
    const norte = await panel(admin, { bodega: 'norte' });
    expect(norte.bodega).toBe('NORTE');
    expect(norte.valores.inventario).toEqual({ actual: 75, anterior: 0 });
    expect(norte.indicadores.entradas).toEqual({ actual: 0, anterior: 0 });
    expect(norte.indicadores.salidas).toEqual({ actual: 0, anterior: 0 });
    expect(norte.indicadores.exactitud.actual).toBeNull();
    expect(norte.indicadores.ordenesTerminadas.actual).toBe(0);
    expect((await admin.get('/api/panel?bodega=NOEXISTE')).status).toBe(404);
  });

  it('sin fechas: los últimos 30 días hasta hoy', async () => {
    const r = expectOk(await ver.get('/api/panel')).body;
    expect(r.periodo).toEqual({ desde: dia(-29), hasta: H, dias: 30, anteriorDesde: dia(-59), anteriorHasta: dia(-30), agrupacion: 'dia' });
  });

  it('«dias» elige los últimos N días hasta hoy (lo usan los períodos predefinidos de la interfaz)', async () => {
    expect(expectOk(await ver.get('/api/panel?dias=7')).body.periodo).toMatchObject({ desde: dia(-6), hasta: H, dias: 7 });
    expect(expectOk(await ver.get('/api/panel?dias=366')).body.periodo).toMatchObject({ desde: dia(-365), dias: 366, agrupacion: 'mes' });
    for (const dias of ['0', '367', 'x', '7.5']) expect((await ver.get('/api/panel').query({ dias })).status, dias).toBe(400);
  });

  it('agrupa por semana (desde el lunes) hasta 120 días y por mes después', async () => {
    const semanas = expectOk(await ver.get('/api/panel').query({ desde: dia(-59), hasta: H })).body;
    expect(semanas.periodo.agrupacion).toBe('semana');
    expect(semanas.serie[0].inicio).toBe(dia(-59));
    for (const b of semanas.serie.slice(1)) expect(new Date(b.inicio + 'T00:00:00Z').getUTCDay()).toBe(1);
    const meses = expectOk(await ver.get('/api/panel').query({ desde: dia(-365), hasta: H })).body;
    expect(meses.periodo).toMatchObject({ dias: 366, agrupacion: 'mes' });
    expect(meses.serie.slice(1).every((b: { inicio: string }) => b.inicio.endsWith('-01'))).toBe(true);
    expect(meses.indicadores.salidas.actual).toBe(142);
  });

  it('valida las fechas', async () => {
    const casos: [Record<string, string>, string][] = [
      [{ desde: H, hasta: dia(-1) }, 'La fecha «desde» debe ser antes de la fecha «hasta».'],
      [{ hasta: dia(1) }, 'La fecha final no puede ser de un día que no ha llegado. Use hoy o una fecha anterior.'],
      [{ desde: dia(-366), hasta: H }, 'El período es muy largo: elija como máximo 366 días.'],
      [{ desde: '2026-02-31', hasta: H }, 'Una de las fechas del período no existe. Elíjalas en el calendario.'],
      [{ hasta: 'ayer' }, 'Una de las fechas del período no existe. Elíjalas en el calendario.']
    ];
    for (const [q, mensaje] of casos) {
      const r = await ver.get('/api/panel').query(q);
      expect(r.status, JSON.stringify(q)).toBe(400);
      expect(r.body.mensaje).toBe(mensaje);
    }
  });

  it('no cambia ningún dato ni deja eventos de auditoría', async () => {
    const antes = await e.sql<{ n: number }>('SELECT (SELECT COUNT(*) FROM movimientos) + (SELECT COUNT(*) FROM auditoria) AS n');
    await panel(admin);
    const despues = await e.sql<{ n: number }>('SELECT (SELECT COUNT(*) FROM movimientos) + (SELECT COUNT(*) FROM auditoria) AS n');
    expect(despues[0].n).toBe(antes[0].n);
  });
});

describe('Funciones de cálculo', () => {
  it('período: el anterior termina el día antes y dura lo mismo', () => {
    expect(resolverPeriodo('2026-03-01', '2026-03-31', '2026-11-29')).toEqual({
      desde: '2026-03-01', hasta: '2026-03-31', dias: 31, anteriorDesde: '2026-01-29', anteriorHasta: '2026-02-28', agrupacion: 'dia'
    });
    expect(resolverPeriodo(undefined, '2024-03-10', '2026-11-29')).toMatchObject({ desde: '2024-02-10', dias: 30 }); // año bisiesto
    expect(resolverPeriodo('2026-01-01', undefined, '2026-04-30').agrupacion).toBe('semana');
    expect(resolverPeriodo('2026-01-01', undefined, '2026-05-01').agrupacion).toBe('mes');
  });

  it('barras de la gráfica', () => {
    // 2026-11-25 es miércoles: su semana empieza el lunes 23, pero nunca antes de «desde»
    expect(inicioCubeta('2026-11-25', { desde: '2026-11-01', agrupacion: 'semana' })).toBe('2026-11-23');
    expect(inicioCubeta('2026-11-25', { desde: '2026-11-24', agrupacion: 'semana' })).toBe('2026-11-24');
    expect(inicioCubeta('2026-11-25', { desde: '2026-10-15', agrupacion: 'mes' })).toBe('2026-11-01');
    expect(cubetas({ desde: '2026-10-15', hasta: '2027-01-02', agrupacion: 'mes' })).toEqual(['2026-10-15', '2026-11-01', '2026-12-01', '2027-01-01']);
    expect(cubetas({ desde: '2026-11-26', hasta: '2026-12-08', agrupacion: 'semana' })).toEqual(['2026-11-26', '2026-11-30', '2026-12-07']);
  });

  it('ABC: el producto que cruza el 80 % sigue siendo A; el que cruza el 95 %, B', () => {
    const r = clasificarAbc([
      { codigo: 'X5', valor: 3 }, { codigo: 'X1', valor: 70 }, { codigo: 'X2', valor: 15 }, { codigo: 'X3', valor: 10 },
      { codigo: 'X4', valor: 2 }, { codigo: 'X0', valor: 0 }
    ]);
    expect(r.map((i) => [i.codigo, i.clase, i.acumulado])).toEqual([['X1', 'A', 70], ['X2', 'A', 85], ['X3', 'B', 95], ['X5', 'C', 98], ['X4', 'C', 100]]);
    expect(clasificarAbc([])).toEqual([]);
    // Empate en el valor: por código
    expect(clasificarAbc([{ codigo: 'B', valor: 5 }, { codigo: 'A', valor: 5 }]).map((i) => i.codigo)).toEqual(['A', 'B']);
  });

  it('rotación, días de inventario y porcentajes sin base', () => {
    expect(rotacion(600, 1070, 2470)).toBeCloseTo(0.339, 3);
    expect(rotacion(100, 0, 0)).toBeNull();
    expect(diasInventario(10, null)).toBeNull();
    expect(diasInventario(30, 2)).toBe(15);
    expect(porcentaje(1, 3)).toBe(33.3);
    expect(porcentaje(0, 0)).toBeNull();
  });
});
