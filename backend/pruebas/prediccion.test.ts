// Pronóstico por producto, pedido sugerido, parámetros de la empresa y órdenes creadas desde el pedido.
// Los resultados esperados se calcularon a mano (ver los comentarios).
//
// Escenario (S = lunes de la semana actual; las semanas S−20 a S−1 están completas):
//   A001: compra directa a P1 de 215 u a $100 el lunes S−20 y salidas de 10 u cada miércoles de S−20 a S−1
//         → demanda constante de 10 por semana; stock 15; una orden ENVIADA a P1 por 5 (por recibir 5).
//         P1 tiene 14 días de entrega acordados y ninguna orden recibida.
//   B001: sin movimientos, stock mínimo 4.
//   C001: ingreso de 1000 u en S−20, las mismas salidas, y una orden a P2 recibida 3 días después de enviada.
//   I001: inactivo (no entra al pedido).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { lunesDe, sumarDias, ventanaSemanas } from '../src/modulos/prediccion.js';
import { crearEntorno, expectOk, type Entorno } from './ayuda.js';

let e: Entorno;
let adm: TestAgent, bod: TestAgent, ver: TestAgent;
let H = '', S = '';
let p1 = 0, p2 = 0;
const TRES_DIAS = 3 * 86_400_000;

beforeAll(async () => {
  e = await crearEntorno();
  let a = await e.agente('admin');
  for (const [codigo, stockMin] of [['A001', 5], ['B001', 4], ['C001', 0], ['I001', 0]] as const) {
    expectOk(await a.post('/api/productos').send({ codigo, nombre: 'Producto ' + codigo, unidad: 'Unidades', grupo: 'General', stockMin }), 201);
  }
  p1 = expectOk(await a.post('/api/proveedores').send({ nombre: 'Proveedor uno', diasEntrega: 14 }), 201).body.id;
  p2 = expectOk(await a.post('/api/proveedores').send({ nombre: 'Proveedor dos' }), 201).body.id;
  // Orden a P2 enviada hoy y recibida 3 días después → tiempo de entrega medido: 3 días
  expectOk(await a.post('/api/ordenes-compra').send({ proveedor: p2, bodega: 'PRINCIPAL', lineas: [{ codigo: 'C001', cantidad: 10, costo: 50 }] }), 201);
  expectOk(await a.post('/api/ordenes-compra/OC-000001/envio'));
  e.avanzar(TRES_DIAS);
  a = await e.agente('admin');
  H = e.deps.reloj.hoy();
  S = lunesDe(H);
  expectOk(await a.post('/api/recepciones').send({ orden: 'OC-000001', fecha: H, lineas: [{ codigo: 'C001', cantidad: 10 }] }), 201);

  expectOk(await a.post('/api/recepciones').send({ proveedor: p1, bodega: 'PRINCIPAL', fecha: sumarDias(S, -140), lineas: [{ codigo: 'A001', cantidad: 215, costo: 100 }] }), 201);
  expectOk(await a.post('/api/movimientos').send({ codigo: 'C001', fecha: sumarDias(S, -140), tipo: 'INGRESO', cantidad: 1000 }), 201);
  for (let k = -20; k <= -1; k++) {
    for (const codigo of ['A001', 'C001']) {
      expectOk(await a.post('/api/movimientos').send({ codigo, fecha: sumarDias(S, 7 * k + 2), tipo: 'SALIDA', cantidad: 10 }), 201);
    }
  }
  expectOk(await a.post('/api/ordenes-compra').send({ proveedor: p1, bodega: 'PRINCIPAL', lineas: [{ codigo: 'A001', cantidad: 5, costo: 100 }] }), 201);
  expectOk(await a.post('/api/ordenes-compra/OC-000002/envio'));
  expectOk(await a.patch('/api/productos/I001/estado').send({ activo: false }));
  adm = a;
  bod = await e.agente('bodega1');
  ver = await e.agente('ver1');
}, 120_000);
afterAll(async () => { await e?.cerrar(); });

describe('Semanas', () => {
  it('la semana va de lunes a domingo y la actual no cuenta', () => {
    expect(lunesDe('2026-11-29')).toBe('2026-11-23'); // domingo
    expect(lunesDe('2026-11-23')).toBe('2026-11-23'); // lunes
    expect(ventanaSemanas('2026-11-26')).toEqual({ actual: '2026-11-23', ultima: '2026-11-16', desde: sumarDias('2026-11-23', -7 * 156) });
  });
});

describe('Pronóstico de un producto', () => {
  it('demanda constante: 10 por semana, sin error, tipo suave', async () => {
    const r = expectOk(await ver.get('/api/prediccion/productos/a001')).body;
    expect(r.producto).toMatchObject({ codigo: 'A001', unidad: 'Unidades', activo: true });
    expect(r.semanaActual).toBe(S);
    expect(r.historial).toHaveLength(20);
    expect(r.historial[0]).toEqual({ semana: sumarDias(S, -140), cantidad: 10 });
    expect(r.historial.at(-1)).toEqual({ semana: sumarDias(S, -7), cantidad: 10 });
    expect(r.pronostico).toEqual([0, 1, 2, 3].map((i) => ({ semana: sumarDias(S, 7 * i), cantidad: 10, minimo: 10, maximo: 10 })));
    expect(r).toMatchObject({ clase: 'SUAVE', nombreClase: 'Suave', adi: 1, cv2: 0, semanasHistoria: 20, semanasConDemanda: 20, historiaCorta: false, sigma: 0 });
    expect(r.modelo).toMatchObject({ codigo: 'SES', nombre: 'Suavización exponencial simple' });
    // 20 semanas → 6 de validación; sin error ni en el motor ni en el promedio móvil (ventana de 4, la primera en empate)
    expect(r.error).toEqual({ semanasValidacion: 6, mae: 0, mape: 0, maePromedioMovil: 0, mapePromedioMovil: 0, ventanaPromedioMovil: 4 });
    expect(r.modelos).toHaveLength(7);
    expect(r.modelos.filter((m: { elegido: boolean }) => m.elegido)).toHaveLength(1);
  });

  it('producto sin movimientos: historia corta, pronóstico 0 y sin error de validación', async () => {
    const r = expectOk(await bod.get('/api/prediccion/productos/B001')).body;
    expect(r).toMatchObject({ historial: [], clase: 'SIN_DEMANDA', historiaCorta: true, error: null, semanasHistoria: 0 });
    expect(r.pronostico.map((x: { cantidad: number }) => x.cantidad)).toEqual([0, 0, 0, 0]);
    expect(r.modelo.codigo).toBe('PROMEDIO_MOVIL');
  });

  it('producto que no existe', async () => {
    expect((await adm.get('/api/prediccion/productos/NO-EXISTE')).status).toBe(404);
  });
});

describe('Pedido sugerido', () => {
  it('cantidades calculadas con los parámetros de la empresa (95 %, revisión cada 7 días)', async () => {
    const r = expectOk(await adm.get('/api/pedido-sugerido')).body;
    expect(r.empresa).toEqual({ nivelServicio: 95, diasRevision: 7 });
    expect(r.parametros).toEqual({ nivelServicio: 95, diasRevision: 7, z: 1.645 });
    expect(r.resumen).toEqual({ productosRevisados: 3, productosAPedir: 2, historiaCorta: 1, valorEstimado: 1500 });
    expect(r.grupos.map((g: { proveedor: { nombre: string } | null }) => g.proveedor?.nombre ?? null)).toEqual(['Proveedor uno', null]);

    // A001 con P1: 14 + 7 = 21 días = 3 semanas → demanda 30; σ = 0, así que el stock de seguridad es el mínimo (5);
    // objetivo 35; posición = 15 en stock + 5 por recibir = 20 → pedir 15 (× $100 = $1.500)
    const [g1, g2] = r.grupos;
    expect(g1).toMatchObject({ diasEntrega: 14, origenDiasEntrega: 'ACORDADO', ordenesMedidas: 0, fechaEsperada: sumarDias(H, 14), productosAPedir: 1, valor: 1500 });
    expect(g1.lineas).toEqual([expect.objectContaining({
      codigo: 'A001', clase: 'SUAVE', modelo: 'SES', historiaCorta: false, pronosticoSemanal: 10, sigma: 0,
      stockMinimo: 5, stock: 15, enTransito: 0, porRecibir: 5, enBorrador: 0, diasProteccion: 21, semanasProteccion: 3, demandaProteccion: 30, z: 1.645,
      stockSeguridadCalculado: 0, stockSeguridad: 5, usaStockMinimo: true, objetivo: 35, posicion: 20, cantidad: 15, costo: 100, valor: 1500
    })]);
    // B001 sin proveedor: 7 días de entrega predeterminados, sin historia → pide hasta su stock mínimo
    expect(g2).toMatchObject({ proveedor: null, diasEntrega: 7, origenDiasEntrega: 'PREDETERMINADO' });
    expect(g2.lineas).toEqual([expect.objectContaining({ codigo: 'B001', historiaCorta: true, demandaProteccion: 0, stockSeguridad: 4, cantidad: 4, costo: 0 })]);
  });

  it('con «todos» aparecen los que no necesitan pedido, y el tiempo de entrega medido de P2', async () => {
    const r = expectOk(await adm.get('/api/pedido-sugerido').query({ todos: 'true' })).body;
    const g = r.grupos.find((x: { proveedor: { id: number } | null }) => x.proveedor?.id === p2);
    expect(g).toMatchObject({ diasEntrega: 3, origenDiasEntrega: 'HISTORIA', ordenesMedidas: 1, productosAPedir: 0 });
    // C001: 1000 + 10 recibidas − 200 vendidas = 810 → no hace falta pedir
    expect(g.lineas).toEqual([expect.objectContaining({ codigo: 'C001', stock: 810, cantidad: 0, costo: 50 })]);
    expect(r.grupos.flatMap((x: { lineas: { codigo: string }[] }) => x.lineas.map((l) => l.codigo)).sort()).toEqual(['A001', 'B001', 'C001']);
  });

  it('los parámetros se pueden probar sin guardarlos', async () => {
    // 99 % y revisión cada 14 días: 28 días = 4 semanas → demanda 40 + mínimo 5 = 45; posición 20 → 25
    const r = expectOk(await adm.get('/api/pedido-sugerido').query({ nivelServicio: '99', diasRevision: '14' })).body;
    expect(r.parametros).toEqual({ nivelServicio: 99, diasRevision: 14, z: 2.326 });
    expect(r.grupos[0].lineas[0]).toMatchObject({ codigo: 'A001', demandaProteccion: 40, objetivo: 45, cantidad: 25 });
    expect(r.empresa).toEqual({ nivelServicio: 95, diasRevision: 7 });
    for (const q of [{ nivelServicio: '100' }, { nivelServicio: '49' }, { nivelServicio: '95.55' }, { diasRevision: '0' }, { diasRevision: '1.5' }, { nivelServicio: 'x' }]) {
      expect((await adm.get('/api/pedido-sugerido').query(q)).status, JSON.stringify(q)).toBe(400);
    }
  });

  it('BODEGA y CONSULTA lo ven sin costos ni valores', async () => {
    for (const ag of [bod, ver]) {
      const r = expectOk(await ag.get('/api/pedido-sugerido')).body;
      expect(r.resumen).toEqual({ productosRevisados: 3, productosAPedir: 2, historiaCorta: 1 });
      const texto = JSON.stringify(r.grupos);
      expect(texto).not.toContain('"costo"');
      expect(texto).not.toContain('"valor"');
    }
  });

  it('no cuenta productos inactivos ni semanas futuras', async () => {
    const r = expectOk(await adm.get('/api/pedido-sugerido').query({ todos: 'true' })).body;
    expect(JSON.stringify(r)).not.toContain('I001');
  });
});

describe('Parámetros del pedido sugerido en «Mi empresa»', () => {
  it('el ADMIN los cambia y queda en la auditoría', async () => {
    expectOk(await adm.put('/api/empresa/reposicion').send({ nivelServicio: '97,5', diasRevision: 14 }));
    expect(expectOk(await ver.get('/api/empresa')).body.empresa.reposicion).toEqual({ nivelServicio: 97.5, diasRevision: 14 });
    const [ev] = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Parámetros del pedido sugerido editados' ORDER BY id_evento DESC LIMIT 1");
    expect(ev.detalle).toBe('nivel de servicio: 95 % → 97.5 %; revisión: cada 7 → cada 14 días');
    expect(expectOk(await adm.put('/api/empresa/reposicion').send({ nivelServicio: 97.5, diasRevision: 14 })).body.mensaje).toBe('No hubo cambios.');
    expect(expectOk(await adm.get('/api/pedido-sugerido')).body.parametros).toMatchObject({ nivelServicio: 97.5, diasRevision: 14 });
    expectOk(await adm.put('/api/empresa/reposicion').send({ nivelServicio: 95, diasRevision: 7 }));
  });
  it('valida los límites y solo el ADMIN los cambia', async () => {
    for (const c of [{ nivelServicio: 49.9, diasRevision: 7 }, { nivelServicio: 99.95, diasRevision: 7 }, { nivelServicio: 95, diasRevision: 91 }, { nivelServicio: 95, diasRevision: '' }]) {
      expect((await adm.put('/api/empresa/reposicion').send(c)).status, JSON.stringify(c)).toBe(400);
    }
    expect((await bod.put('/api/empresa/reposicion').send({ nivelServicio: 90, diasRevision: 7 })).status).toBe(403);
  });
});

describe('Días de entrega acordados del proveedor', () => {
  it('se validan, se pueden borrar y el cambio queda en la auditoría', async () => {
    const id = expectOk(await adm.post('/api/proveedores').send({ nombre: 'Proveedor tres', diasEntrega: '5' }), 201).body.id;
    const leer = async () => expectOk(await adm.get('/api/proveedores')).body.proveedores.find((p: { id: number }) => p.id === id);
    expect((await leer()).diasEntrega).toBe(5);
    for (const v of ['abc', 366, -1, 2.5]) expect((await adm.put(`/api/proveedores/${id}`).send({ nombre: 'Proveedor tres', diasEntrega: v })).status, String(v)).toBe(400);
    expectOk(await adm.put(`/api/proveedores/${id}`).send({ nombre: 'Proveedor tres', diasEntrega: '' }));
    expect((await leer()).diasEntrega).toBeNull();
    const [ev] = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Proveedor editado' ORDER BY id_evento DESC LIMIT 1");
    expect(ev.detalle).toBe('días de entrega: 5 → (vacío)');
  });
});

describe('Órdenes creadas desde el pedido sugerido', () => {
  const contar = async () => (await e.sql<{ n: number }>('SELECT COUNT(*) AS n FROM ordenes_compra'))[0].n;

  it('crea una orden en BORRADOR por proveedor, con su origen y la fecha esperada', async () => {
    const antes = await contar();
    const r = expectOk(await adm.post('/api/pedido-sugerido/ordenes').send({
      bodega: 'PRINCIPAL',
      ordenes: [
        { proveedor: p1, diasEntrega: 14, lineas: [{ codigo: 'A001', cantidad: 15, costo: 100 }] },
        { proveedor: p2, diasEntrega: 2.4, lineas: [{ codigo: 'C001', cantidad: 3, costo: 50 }, { codigo: 'B001', cantidad: 4, costo: 0 }] }
      ]
    }), 201).body;
    expect(r.ordenes).toEqual(['OC-000003', 'OC-000004']);
    expect(r.mensaje).toContain('Se crearon 2 órdenes');
    expect(await contar()).toBe(antes + 2);
    const o1 = expectOk(await ver.get('/api/ordenes-compra/OC-000003')).body.orden;
    expect(o1).toMatchObject({ estado: 'BORRADOR', origen: 'PEDIDO_SUGERIDO', fechaEsperadaIso: sumarDias(H, 14), observaciones: 'Creada desde el pedido sugerido.', valor: 1500 });
    const o2 = expectOk(await ver.get('/api/ordenes-compra/OC-000004')).body.orden;
    expect(o2).toMatchObject({ origen: 'PEDIDO_SUGERIDO', fechaEsperadaIso: sumarDias(H, 3), productos: 2 });
    // Una orden escrita a mano sigue siendo MANUAL
    expect(expectOk(await ver.get('/api/ordenes-compra/OC-000002')).body.orden.origen).toBe('MANUAL');
    const [ev] = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Orden de compra creada' AND objeto = 'OC-000003'");
    expect(ev.detalle).toBe('Desde el pedido sugerido · Proveedor uno · PRINCIPAL · A001 × 15 · Valor 1500');
    // El borrador no cuenta como «por recibir» hasta que se envía, pero el pedido avisa cuánto hay en borrador
    const lineas = expectOk(await adm.get('/api/pedido-sugerido')).body.grupos.flatMap((g: { lineas: unknown[] }) => g.lineas);
    expect(lineas.find((l: { codigo: string }) => l.codigo === 'A001')).toMatchObject({ porRecibir: 5, enBorrador: 15, cantidad: 15 });
    expect(lineas.find((l: { codigo: string }) => l.codigo === 'B001')).toMatchObject({ enBorrador: 4 });
  });

  it('todas o ninguna: si una orden falla no se crea ninguna', async () => {
    const antes = await contar();
    const r = await adm.post('/api/pedido-sugerido/ordenes').send({ ordenes: [
      { proveedor: p1, lineas: [{ codigo: 'A001', cantidad: 1, costo: 100 }] },
      { proveedor: p2, lineas: [{ codigo: 'I001', cantidad: 1, costo: 1 }] }
    ] });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toBe('El producto I001 está inactivo, así que no se puede usar. Actívelo de nuevo primero.');
    expect(await contar()).toBe(antes);
  });

  it('valida los datos y solo el ADMIN las crea', async () => {
    const casos: [Record<string, unknown>, number, string?][] = [
      [{ ordenes: [] }, 400],
      [{ ordenes: [{ proveedor: p1, lineas: [{ codigo: 'A001', cantidad: 1, costo: 1 }] }, { proveedor: String(p1), lineas: [{ codigo: 'C001', cantidad: 1, costo: 1 }] }] }, 400, 'Un proveedor aparece en dos órdenes; junte sus productos en una sola.'],
      [{ ordenes: [{ proveedor: p1, lineas: [] }] }, 400, 'Agregue al menos un producto a la orden.'],
      [{ ordenes: [{ proveedor: p1, lineas: [{ codigo: 'A001', cantidad: 0, costo: 1 }] }] }, 400],
      [{ ordenes: [{ proveedor: p1, lineas: [{ codigo: 'A001', cantidad: 1 }] }] }, 400, 'Escriba el costo de cada unidad de A001 (0 o más).'],
      [{ ordenes: [{ proveedor: 999999, lineas: [{ codigo: 'A001', cantidad: 1, costo: 1 }] }] }, 404, 'Ese proveedor no existe. Elija uno de la lista.'],
      [{ bodega: 'NO-EXISTE', ordenes: [{ proveedor: p1, lineas: [{ codigo: 'A001', cantidad: 1, costo: 1 }] }] }, 404, 'Esa bodega no existe. Elija una de la lista.']
    ];
    for (const [cuerpo, estado, mensaje] of casos) {
      const r = await adm.post('/api/pedido-sugerido/ordenes').send(cuerpo);
      expect(r.status, JSON.stringify(cuerpo)).toBe(estado);
      if (mensaje) expect(r.body.mensaje).toBe(mensaje);
    }
    expect((await bod.post('/api/pedido-sugerido/ordenes').send({ ordenes: [{ proveedor: p1, lineas: [{ codigo: 'A001', cantidad: 1, costo: 1 }] }] })).status).toBe(403);
  });
});
