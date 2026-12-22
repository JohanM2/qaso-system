// Proveedores, órdenes de compra y recepción de mercancía (permisos, estados, concurrencia e integridad).
import path from 'node:path';
import mysql from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import { digitoVerificacion, normalizarNit } from '../src/modulos/compras_comun.js';
import { restaurarRespaldo } from '../src/respaldo.js';
import { cargarDemo, crearEntorno, entorno, expectOk, migrar, type Entorno } from './ayuda.js';

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
const FECHA = '2026-11-20';
let prvA: number, prvB: number;

beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin); // en PRINCIPAL: P001 = 5, P002 = 0, P003 = 8.5, P004 = 23
  expectOk(await admin.post('/api/bodegas').send({ codigo: 'NORTE', nombre: 'Bodega norte' }), 201);
  // bodega1 trabaja solo en PRINCIPAL (asignación por defecto)
});
afterAll(async () => { await e?.cerrar(); });

const ultimaAuditoria = async (accion: string) =>
  (await e.sql<{ objeto: string; detalle: string; usuario: string }>('SELECT objeto, detalle, usuario FROM auditoria WHERE accion = ? ORDER BY id_evento DESC LIMIT 1', [accion]))[0];
const stock = async (codigo: string, bodega = 'PRINCIPAL') =>
  (await ver.get('/api/stock?bodega=' + bodega)).body.productos.find((p: { codigo: string }) => p.codigo === codigo) as
    { cantidad: number; total: number; porRecibir: number; estado: string };
const orden = async (numero: string, ag: TestAgent = ver) => (await ag.get('/api/ordenes-compra/' + numero)).body.orden;
const crearOrden = (datos: Record<string, unknown> = {}) =>
  admin.post('/api/ordenes-compra').send({ proveedor: prvA, bodega: 'PRINCIPAL', fecha: FECHA, lineas: [{ codigo: 'P002', cantidad: 10, costo: 1000 }], ...datos });
const nuevaEnviada = async (datos: Record<string, unknown> = {}) => {
  const n = expectOk(await crearOrden(datos), 201).body.numero as string;
  expectOk(await admin.post(`/api/ordenes-compra/${n}/envio`));
  return n;
};
const recibir = (ag: TestAgent, datos: Record<string, unknown>) => ag.post('/api/recepciones').send({ fecha: FECHA, ...datos });

describe('NIT', () => {
  it('calcula el dígito de verificación con los pesos de la DIAN', () => {
    expect(digitoVerificacion('900123456')).toBe(8);
    expect(digitoVerificacion('800197268')).toBe(4); // NIT público de la DIAN: 800.197.268-4
    expect(digitoVerificacion('900000001')).toBe(2); // 1·3 + 9·41 = 372; 372 mod 11 = 9; 11 − 9 = 2
    expect(digitoVerificacion('12345')).toBe(8);    // 5·3 + 4·7 + 3·13 + 2·17 + 1·19 = 135; 135 mod 11 = 3; 11 − 3 = 8
    expect(digitoVerificacion('00004')).toBe(1);    // residuo 1: el DV es 1
    expect(digitoVerificacion('00000')).toBe(0);    // residuo 0: el DV es 0
  });
  it('normaliza puntos y espacios, calcula el DV si falta y rechaza uno incorrecto', () => {
    expect(normalizarNit('900.123.456')).toBe('900123456-8');
    expect(normalizarNit(' 900 123 456 - 8 ')).toBe('900123456-8');
    expect(normalizarNit('')).toBeNull();
    expect(() => normalizarNit('900123456-7')).toThrow('El número después del guion no corresponde a ese NIT: para 900123456 debe ser 8.');
    expect(() => normalizarNit('12-3')).toThrow(/5 a 15 números/);
    expect(() => normalizarNit('ABC123456')).toThrow(/5 a 15 números/);
  });
});

describe('Proveedores', () => {
  it('ADMIN crea un proveedor; el NIT se guarda con su dígito de verificación', async () => {
    const r = await admin.post('/api/proveedores').send({
      nit: '900.123.456', nombre: '  Distribuidora   Uno ', contacto: 'Laura Gómez', telefono: '+57 300 000 0001', correo: 'Ventas@Uno.Test', direccion: 'Calle ficticia 1'
    });
    expect(r.status).toBe(201);
    prvA = r.body.id;
    const r2 = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Suministros Dos' }), 201);
    prvB = r2.body.id;
    const lista = (await ver.get('/api/proveedores')).body.proveedores;
    expect(lista.find((p: { id: number }) => p.id === prvA)).toMatchObject({
      nit: '900123456-8', nombre: 'Distribuidora Uno', correo: 'ventas@uno.test', activo: true, ordenesAbiertas: 0, ultimaCompra: ''
    });
    expect(await ultimaAuditoria('Proveedor creado')).toMatchObject({ objeto: 'Suministros Dos', detalle: 'Sin NIT' });
  });

  it.each([
    [{ nombre: 'X' }, 400, 'Escriba el nombre del proveedor con 2 a 100 caracteres.'],
    [{ nombre: 'Bueno', correo: 'sin-arroba' }, 400, 'Revise el correo del proveedor: debe ser como nombre@empresa.com.'],
    [{ nombre: 'Bueno', telefono: 'llamar <script>' }, 400, 'Escriba el teléfono solo con números, espacios y los signos + - ( ), como 601 555 1234 ext. 12 (máximo 30).'],
    [{ nombre: 'Bueno', nit: '900123456-7' }, 400, 'El número después del guion no corresponde a ese NIT: para 900123456 debe ser 8.'],
    [{ nombre: 'Otro', nit: '900123456' }, 409, 'Ya hay un proveedor con el NIT 900123456-8: Distribuidora Uno. Búsquelo en la lista.'],
    [{ nombre: 'distribuidora uno' }, 409, 'Ya hay un proveedor con ese nombre. Búsquelo en la lista.']
  ])('rechaza %o', async (datos, estado, mensaje) => {
    const r = await admin.post('/api/proveedores').send(datos);
    expect(r.status).toBe(estado);
    expect(r.body.mensaje).toBe(mensaje);
  });

  it('solo ADMIN crea, edita e inactiva; todos consultan', async () => {
    expect((await bod.post('/api/proveedores').send({ nombre: 'No permitido' })).status).toBe(403);
    expect((await ver.put(`/api/proveedores/${prvA}`).send({ nombre: 'No permitido' })).status).toBe(403);
    expect((await bod.patch(`/api/proveedores/${prvA}/estado`).send({ activo: false })).status).toBe(403);
    expect((await bod.get('/api/proveedores')).status).toBe(200);
  });

  it('edita y deja en la auditoría lo que cambió', async () => {
    expectOk(await admin.put(`/api/proveedores/${prvB}`).send({ nombre: 'Suministros Dos S.A.S.', nit: '800197268', telefono: '601 000 0000 ext 12' }));
    expect(await ultimaAuditoria('Proveedor editado')).toMatchObject({
      objeto: 'Suministros Dos S.A.S.',
      detalle: 'NIT: (vacío) → 800197268-4; nombre: Suministros Dos → Suministros Dos S.A.S.; teléfono: (vacío) → 601 000 0000 ext 12'
    });
    // Su propio NIT y su propio nombre no cuentan como repetidos
    expectOk(await admin.put(`/api/proveedores/${prvB}`).send({ nombre: 'Suministros Dos S.A.S.', nit: '800197268-4', telefono: '601 000 0000 ext 12' }));
    expect((await admin.put(`/api/proveedores/${prvB}`).send({ nombre: 'Distribuidora Uno' })).status).toBe(409);
    expect((await admin.put('/api/proveedores/99999').send({ nombre: 'Nadie' })).status).toBe(404);
    expect((await admin.put('/api/proveedores/abc').send({ nombre: 'Nadie' })).status).toBe(404);
  });

  it('busca por nombre, NIT o contacto y filtra los activos', async () => {
    const buscar = async (q: string) => (await ver.get('/api/proveedores?' + q)).body.proveedores.map((p: { nombre: string }) => p.nombre);
    expect(await buscar('texto=laura')).toEqual(['Distribuidora Uno']);
    expect(await buscar('texto=800.197')).toEqual(['Suministros Dos S.A.S.']);
    expect(await buscar('texto=%25')).toEqual([]);
  });

  it('inactivar y reactivar; un proveedor inactivo no recibe órdenes', async () => {
    const tmp = expectOk(await admin.post('/api/proveedores').send({ nombre: 'Proveedor temporal' }), 201).body.id;
    expect((await admin.patch(`/api/proveedores/${tmp}/estado`).send({ activo: false })).body.mensaje).toBe('Listo: Proveedor temporal quedó desactivado. Sus compras se conservan.');
    expect((await crearOrden({ proveedor: tmp })).body.mensaje).toBe('El proveedor Proveedor temporal está inactivo. Elija otro, o actívelo de nuevo en Proveedores.');
    expect((await ver.get('/api/proveedores?activos=true')).body.proveedores.map((p: { id: number }) => p.id)).not.toContain(tmp);
    expectOk(await admin.patch(`/api/proveedores/${tmp}/estado`).send({ activo: true }));
    expect(await ultimaAuditoria('Proveedor reactivado')).toMatchObject({ objeto: 'Proveedor temporal' });
  });
});

describe('Órdenes de compra', () => {
  it('ADMIN crea una orden en BORRADOR con número consecutivo', async () => {
    const r = await crearOrden({
      fechaEsperada: '2026-11-27', observaciones: 'Pedido mensual',
      lineas: [{ codigo: 'p003', cantidad: '5.5', costo: '20000' }, { codigo: 'P001', cantidad: 10, costo: 1500 }]
    });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ ok: true, numero: 'OC-000001', mensaje: 'Listo: la orden OC-000001 quedó como borrador. Revísela y luego toque «Enviar al proveedor».' });
    const o = await orden('OC-000001', admin);
    expect(o).toMatchObject({
      numero: 'OC-000001', estado: 'BORRADOR', fechaIso: FECHA, fechaEsperada: '27/11/2026', proveedor: { id: prvA, nombre: 'Distribuidora Uno' },
      bodega: { codigo: 'PRINCIPAL' }, productos: 2, valor: 125000, unidadesPedidas: 15.5, unidadesRecibidas: 0, avance: 0,
      observaciones: 'Pedido mensual', creadoPor: 'admin', puedeEditar: true, puedeEnviar: true, puedeAnular: true, puedeCerrar: false, puedeRecibir: false
    });
    expect(o.lineas).toEqual([
      { codigo: 'P001', nombre: 'Tornillo 1/4"', unidad: 'Unidades', activo: true, cantidad: 10, costo: 1500, subtotal: 15000, recibida: 0, pendiente: 10 },
      { codigo: 'P003', nombre: 'Aceite hidráulico', unidad: 'Litros', activo: true, cantidad: 5.5, costo: 20000, subtotal: 110000, recibida: 0, pendiente: 5.5 }
    ]);
    expect(await orden('1')).toMatchObject({ numero: 'OC-000001', puedeEditar: false });
    expect(await ultimaAuditoria('Orden de compra creada')).toEqual({
      objeto: 'OC-000001', usuario: 'admin', detalle: 'Distribuidora Uno · PRINCIPAL · P001 × 10, P003 × 5.5 · Valor 125000'
    });
    // Un borrador todavía no cuenta como «por recibir»
    expect((await stock('P001')).porRecibir).toBe(0);
  });

  it.each([
    [{ proveedor: '' }, 400, 'Elija el proveedor.'],
    [{ proveedor: 99999 }, 404, 'Ese proveedor no existe. Elija uno de la lista.'],
    [{ bodega: '' }, 400, 'Elija la bodega donde va a llegar la mercancía.'],
    [{ bodega: 'NADA' }, 404, 'Esa bodega no existe. Elija una de la lista.'],
    [{ lineas: [] }, 400, 'Agregue al menos un producto a la orden.'],
    [{ lineas: [{ codigo: '', cantidad: 1, costo: 1 }] }, 400, 'A un producto le falta el código. Escríbalo o quite esa línea.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 1, costo: 1 }, { codigo: 'p001', cantidad: 1, costo: 1 }] }, 400, 'El producto P001 está dos veces en la orden. Déjelo una sola vez con la cantidad total.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 0, costo: 1 }] }, 400, 'Escriba una cantidad mayor que 0 para P001.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 2e9, costo: 1 }] }, 400, 'La cantidad de P001 es demasiado grande. Revise que esté bien escrita.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 1, costo: -1 }] }, 400, 'Escriba el costo de cada unidad de P001 (0 o más).'],
    [{ lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'Escriba el costo de cada unidad de P001 (0 o más).'],
    [{ lineas: [{ codigo: 'P001', cantidad: 1, costo: 2e9 }] }, 400, 'El costo de P001 es demasiado grande. Revise que esté bien escrito.'],
    [{ lineas: [{ codigo: 'NADA', cantidad: 1, costo: 1 }] }, 404, 'No hay ningún producto con el código NADA. Revise el código o créelo primero.'],
    [{ fecha: '2099-01-01' }, 400, 'La fecha de la orden no puede ser de un día que no ha llegado. Use la de hoy o una anterior.'],
    [{ fecha: '2026-02-31' }, 400, 'La fecha de la orden no existe. Elíjala en el calendario.'],
    [{ fechaEsperada: '2026-11-19' }, 400, 'La fecha de entrega no puede ser antes de la fecha de la orden.'],
    [{ observaciones: 'x'.repeat(251) }, 400, 'Las observaciones son muy largas: use máximo 250 caracteres.']
  ])('rechaza %o', async (datos, estado, mensaje) => {
    const r = await crearOrden(datos);
    expect(r.status).toBe(estado);
    expect(r.body.mensaje).toBe(mensaje);
  });

  it('acepta hasta 100 productos y un costo de 0 (por ejemplo, una muestra gratis)', async () => {
    const lineas = Array.from({ length: 101 }, (_, i) => ({ codigo: 'X' + i, cantidad: 1, costo: 1 }));
    expect((await crearOrden({ lineas })).status).toBe(400);
    expectOk(await crearOrden({ lineas: [{ codigo: 'P004', cantidad: 1, costo: 0 }] }), 201); // OC-000002
  });

  it('no incluye productos inactivos y solo ADMIN crea órdenes', async () => {
    expectOk(await admin.post('/api/productos').send({ codigo: 'VIEJO', nombre: 'Producto viejo' }), 201);
    expectOk(await admin.patch('/api/productos/VIEJO/estado').send({ activo: false }));
    expect((await crearOrden({ lineas: [{ codigo: 'VIEJO', cantidad: 1, costo: 1 }] })).body.mensaje).toBe('El producto VIEJO está inactivo, así que no se puede usar. Actívelo de nuevo primero.');
    expect((await bod.post('/api/ordenes-compra').send({ proveedor: prvA, bodega: 'PRINCIPAL', lineas: [] })).status).toBe(403);
  });

  it('un borrador se edita: se reemplazan sus datos y sus productos', async () => {
    const r = await admin.put('/api/ordenes-compra/OC-000002').send({
      proveedor: prvB, bodega: 'NORTE', fecha: FECHA, lineas: [{ codigo: 'P004', cantidad: 3, costo: 4800 }, { codigo: 'P002', cantidad: 2, costo: 25000 }]
    });
    expect(r.body).toMatchObject({ ok: true, mensaje: 'Listo: se guardaron los cambios de la orden OC-000002.' });
    const o = await orden('OC-000002');
    expect(o).toMatchObject({ proveedor: { nombre: 'Suministros Dos S.A.S.' }, bodega: { codigo: 'NORTE' }, valor: 64400, productos: 2 });
    expect(o.lineas.map((l: { codigo: string }) => l.codigo)).toEqual(['P002', 'P004']);
    expect(await ultimaAuditoria('Orden de compra editada')).toMatchObject({ objeto: 'OC-000002' });
    expect((await admin.put('/api/ordenes-compra/OC-999999').send({ proveedor: prvA, bodega: 'PRINCIPAL', lineas: [{ codigo: 'P001', cantidad: 1, costo: 1 }] })).status).toBe(404);
  });

  it('al enviarla queda ENVIADA, cuenta como «por recibir» y ya no se edita', async () => {
    const r = await admin.post('/api/ordenes-compra/OC-000001/envio');
    expect(r.body).toEqual({ ok: true, numero: 'OC-000001', mensaje: 'Orden OC-000001 enviada. Ya se puede recibir su mercancía.' });
    expect(await orden('OC-000001', admin)).toMatchObject({ estado: 'ENVIADA', enviadoPor: 'admin', puedeEditar: false, puedeEnviar: false, puedeAnular: true, puedeRecibir: true });
    expect(await orden('OC-000001', bod)).toMatchObject({ puedeRecibir: true, puedeAnular: false });
    expect(await orden('OC-000001')).toMatchObject({ puedeRecibir: false });
    expect(await stock('P001')).toMatchObject({ porRecibir: 10 });
    expect(await stock('P001', 'NORTE')).toMatchObject({ porRecibir: 0 });
    expect(await stock('P001', 'TODAS')).toMatchObject({ porRecibir: 10 });
    expect((await ver.get('/api/resumen')).body.ordenesPorRecibir).toBe(1);
    const ficha = (await ver.get('/api/productos/P003')).body;
    expect(ficha).toMatchObject({ porRecibir: 5.5, ordenesAbiertas: [{ numero: 'OC-000001', bodega: 'PRINCIPAL', fechaEsperada: '27/11/2026', pendiente: 5.5 }], ultimaCompra: null });

    const editar = await admin.put('/api/ordenes-compra/OC-000001').send({ proveedor: prvA, bodega: 'PRINCIPAL', lineas: [{ codigo: 'P001', cantidad: 1, costo: 1 }] });
    expect(editar.status).toBe(409);
    expect(editar.body.mensaje).toBe('No se puede editar la orden OC-000001: ya fue enviada al proveedor.');
    expect((await admin.post('/api/ordenes-compra/OC-000001/envio')).status).toBe(409);
    expect((await bod.post('/api/ordenes-compra/OC-000002/envio')).status).toBe(403);
    expect(await ultimaAuditoria('Orden de compra enviada')).toMatchObject({ objeto: 'OC-000001' });
  });

  it('no se envía si el proveedor o un producto se inactivaron después de crearla', async () => {
    const n = expectOk(await crearOrden({ lineas: [{ codigo: 'P004', cantidad: 1, costo: 10 }] }), 201).body.numero;
    expectOk(await admin.post('/api/productos').send({ codigo: 'TEMP', nombre: 'Temporal' }), 201);
    expectOk(await admin.put('/api/ordenes-compra/' + n).send({ proveedor: prvA, bodega: 'PRINCIPAL', fecha: FECHA, lineas: [{ codigo: 'TEMP', cantidad: 1, costo: 10 }] }));
    expectOk(await admin.patch('/api/productos/TEMP/estado').send({ activo: false }));
    expect((await admin.post(`/api/ordenes-compra/${n}/envio`)).body.mensaje).toBe('El producto TEMP está inactivo, así que no se puede usar. Actívelo de nuevo primero.');
    expect((await admin.post(`/api/ordenes-compra/${n}/anulacion`).send({ motivo: 'Producto descontinuado' })).status).toBe(200);
  });

  it('anular: con motivo, solo en BORRADOR o ENVIADA', async () => {
    const n = await nuevaEnviada();
    expect((await admin.post(`/api/ordenes-compra/${n}/anulacion`).send({ motivo: 'no' })).body.mensaje).toBe('Explique el motivo de la anulación (al menos 5 letras).');
    expect((await bod.post(`/api/ordenes-compra/${n}/anulacion`).send({ motivo: 'Pedido duplicado' })).status).toBe(403);
    expect((await admin.post(`/api/ordenes-compra/${n}/anulacion`).send({ motivo: 'Pedido duplicado' })).body.mensaje).toBe(`Listo: la orden ${n} quedó anulada.`);
    expect(await orden(n, admin)).toMatchObject({ estado: 'ANULADA', anuladoPor: 'admin', motivoAnulacion: 'Pedido duplicado', puedeAnular: false, puedeRecibir: false });
    expect((await orden(n)).lineas[0].pendiente).toBe(0);
    const otra = await admin.post(`/api/ordenes-compra/${n}/anulacion`).send({ motivo: 'Otra vez' });
    expect(otra.status).toBe(409);
    expect(otra.body.mensaje).toBe(`No se puede anular la orden ${n}: está anulada.`);
    expect(await ultimaAuditoria('Orden de compra anulada')).toMatchObject({ objeto: n, detalle: 'Estaba ENVIADA · Motivo: Pedido duplicado' });
  });

  it('lista con filtros de estado, proveedor, bodega, producto y fechas', async () => {
    const numeros = async (q: string) => (await ver.get('/api/ordenes-compra?' + q)).body.ordenes.map((o: { numero: string }) => o.numero);
    expect((await numeros(''))[0]).toBe('OC-000004');
    expect(await numeros('estado=borrador')).toEqual(['OC-000002']);
    expect(await numeros('estado=ABIERTAS')).toEqual(['OC-000001']);
    expect(await numeros('proveedor=' + prvB)).toEqual(['OC-000002']);
    expect(await numeros('bodega=NORTE')).toEqual(['OC-000002']);
    expect(await numeros('producto=p003')).toEqual(['OC-000001']);
    expect(await numeros('desde=2026-11-21')).toEqual([]);
    expect((await ver.get('/api/ordenes-compra?estado=PERDIDA')).body.mensaje).toBe('Ese estado de orden no existe. Elija uno de la lista.');
    expect((await ver.get('/api/ordenes-compra?bodega=NADA')).status).toBe(404);
    expect((await ver.get('/api/ordenes-compra?desde=2026-11-21&hasta=2026-11-20')).status).toBe(400);
    expect((await ver.get('/api/ordenes-compra/OC-ABC')).status).toBe(404);
    expect((await ver.get('/api/ordenes-compra/OC-999')).status).toBe(404);
  });
});

describe('Recepción contra una orden', () => {
  it('recepción parcial: entra al stock con el costo de la orden y la orden queda PARCIAL', async () => {
    const r = await recibir(bod, { orden: 'OC-000001', documento: 'FAC-77', lineas: [{ codigo: 'P001', cantidad: 4 }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      numero: 'R-000001', orden: 'OC-000001', estadoOrden: 'PARCIAL',
      mensaje: 'Recepción R-000001 guardada. A la orden OC-000001 le faltan 2 productos por llegar.'
    });
    expect(await stock('P001')).toMatchObject({ cantidad: 9, porRecibir: 6 });
    const [m] = await e.sql<{ tipo: string; cantidad: number; costo_unitario: number; stock_resultante: number; observaciones: string }>(
      'SELECT tipo, cantidad, costo_unitario, stock_resultante, observaciones FROM movimientos WHERE id_recepcion = ?', [r.body.id]);
    expect(m).toEqual({ tipo: 'INGRESO', cantidad: 4, costo_unitario: 1500, stock_resultante: 9, observaciones: 'Recepción R-000001 · OC-000001 · Distribuidora Uno · Doc. FAC-77' });
    const o = await orden('OC-000001', admin);
    expect(o).toMatchObject({ estado: 'PARCIAL', unidadesRecibidas: 4, avance: 26, recepciones: 1, puedeAnular: false, puedeCerrar: true });
    expect(o.lineas.find((l: { codigo: string }) => l.codigo === 'P001')).toMatchObject({ recibida: 4, pendiente: 6 });
    expect(o.historialRecepciones).toEqual([{ numero: 'R-000001', fecha: '20/11/2026', documento: 'FAC-77', registradoPor: 'bodega1', unidades: 4, valor: 6000 }]);
    expect(await ultimaAuditoria('Mercancía recibida')).toEqual({
      objeto: 'R-000001', usuario: 'bodega1', detalle: 'OC-000001 · Distribuidora Uno · PRINCIPAL · P001 × 4 · Doc. FAC-77 · Orden parcial'
    });
    const hist = (await ver.get('/api/movimientos?desde=2026-11-20&hasta=2026-11-20&tipo=INGRESO')).body.movimientos;
    expect(hist[0]).toMatchObject({ codigo: 'P001', recepcion: 'R-000001', traslado: '' });
    expect((await ver.get('/api/productos/P001')).body.movimientos[0]).toMatchObject({ tipo: 'INGRESO', recepcion: 'R-000001' });
  });

  it.each([
    [{ lineas: [{ codigo: 'P001', cantidad: 7 }] }, 400, 'De P001 solo faltan 6. No puede recibir 7: corrija la cantidad.'],
    [{ lineas: [{ codigo: 'P004', cantidad: 1 }] }, 400, 'El producto P004 no está en la orden OC-000001. Si llegó de más, regístrelo como compra directa.'],
    [{ lineas: [] }, 400, 'Agregue al menos un producto que haya llegado.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 1 }, { codigo: 'p001', cantidad: 1 }] }, 400, 'El producto P001 está dos veces. Déjelo una sola vez con la cantidad total.'],
    [{ lineas: [{ codigo: 'P001', cantidad: -1 }] }, 400, 'Escriba una cantidad mayor que 0 para P001.'],
    [{ lineas: [{ codigo: 'P001', cantidad: 1, costo: 'abc' }] }, 400, 'Escriba el costo de cada unidad de P001 (0 o más).'],
    [{ bodega: 'NORTE', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'La mercancía de la orden OC-000001 se recibe en la bodega PRINCIPAL. Elija esa bodega.'],
    [{ fecha: '2026-11-19', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'La fecha de llegada no puede ser antes de la fecha de la orden (20/11/2026).'],
    [{ fecha: '2099-01-01', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'La fecha de llegada no puede ser de un día que no ha llegado. Use la de hoy o una anterior.'],
    [{ documento: 'x'.repeat(41), lineas: [{ codigo: 'P001', cantidad: 1 }] }, 400, 'El número de factura o remisión es muy largo: use máximo 40 caracteres.'],
    [{ orden: 'OC-000002', lineas: [{ codigo: 'P004', cantidad: 1 }] }, 409, 'La orden OC-000002 todavía está en borrador. Envíela al proveedor antes de recibir.'],
    [{ orden: 'OC-000004', lineas: [{ codigo: 'P002', cantidad: 1 }] }, 409, 'La orden OC-000004 está anulada. Si llegó algo, regístrelo como compra directa.'],
    [{ orden: 'OC-999999', lineas: [{ codigo: 'P001', cantidad: 1 }] }, 404, 'Esa orden de compra no existe. Búsquela en la lista de órdenes.']
  ])('rechaza %o', async (datos, estado, mensaje) => {
    const r = await recibir(admin, { orden: 'OC-000001', ...datos });
    expect(r.status).toBe(estado);
    expect(r.body.mensaje).toBe(mensaje);
  });

  it('si una línea falla no se registra nada', async () => {
    const antes = await e.sql('SELECT COUNT(*) AS n FROM movimientos');
    await recibir(admin, { orden: 'OC-000001', lineas: [{ codigo: 'P003', cantidad: 1 }, { codigo: 'P001', cantidad: 99 }] });
    expect(await e.sql('SELECT COUNT(*) AS n FROM movimientos')).toEqual(antes);
    expect(await e.sql('SELECT COUNT(*) AS n FROM recepciones')).toEqual([{ n: 1 }]);
  });

  it('CONSULTA no recibe; BODEGA solo en sus bodegas asignadas', async () => {
    expect((await recibir(ver, { orden: 'OC-000001', lineas: [{ codigo: 'P001', cantidad: 1 }] })).status).toBe(403);
    const n = await nuevaEnviada({ bodega: 'NORTE' });
    expect(await orden(n, bod)).toMatchObject({ puedeRecibir: false });
    expect((await recibir(bod, { orden: n, lineas: [{ codigo: 'P002', cantidad: 1 }] })).body.mensaje).toBe('No tiene asignada la bodega NORTE para recibir compras. Pida a un administrador que se la asigne en Usuarios.');
    expectOk(await recibir(admin, { orden: n, lineas: [{ codigo: 'P002', cantidad: 10 }] }), 201);
    expect(await stock('P002', 'NORTE')).toMatchObject({ cantidad: 10 });
  });

  it('al llegar lo que faltaba queda RECIBIDA; el costo de la factura puede ser otro', async () => {
    const r = await recibir(admin, { orden: 'OC-000001', lineas: [{ codigo: 'P001', cantidad: 6 }, { codigo: 'P003', cantidad: 5.5, costo: 21000 }] });
    expect(r.body).toMatchObject({ estadoOrden: 'RECIBIDA', mensaje: `Recepción ${r.body.numero} guardada. La orden OC-000001 ya llegó completa.` });
    expect(await orden('OC-000001', admin)).toMatchObject({ estado: 'RECIBIDA', avance: 100, puedeCerrar: false, puedeRecibir: false });
    expect(await stock('P003')).toMatchObject({ cantidad: 14, porRecibir: 0 });
    expect((await ver.get('/api/productos/P003')).body.ultimaCompra).toEqual({ costo: 21000, fecha: '20/11/2026', proveedor: 'Distribuidora Uno' });
    const otra = await recibir(admin, { orden: 'OC-000001', lineas: [{ codigo: 'P001', cantidad: 1 }] });
    expect(otra.status).toBe(409);
    expect(otra.body.mensaje).toBe('La orden OC-000001 ya llegó completa: no hay nada más que recibir.');
    expect((await ver.get('/api/proveedores')).body.proveedores.find((p: { id: number }) => p.id === prvA).ultimaCompra).toBe('20/11/2026');
  });

  it('cerrar una orden PARCIAL: lo que faltaba ya no se espera', async () => {
    const n = await nuevaEnviada({ lineas: [{ codigo: 'P004', cantidad: 10, costo: 5000 }] });
    expect((await admin.post(`/api/ordenes-compra/${n}/cierre`).send({ motivo: 'Todavía no llega nada' })).body.mensaje).toBe(`No se puede cerrar la orden ${n}: ya fue enviada al proveedor.`);
    expectOk(await recibir(bod, { orden: n, lineas: [{ codigo: 'P004', cantidad: 4 }] }), 201);
    expect((await stock('P004')).porRecibir).toBe(6);
    const anular = await admin.post(`/api/ordenes-compra/${n}/anulacion`).send({ motivo: 'Ya no se necesita' });
    expect(anular.body.mensaje).toBe(`No se puede anular la orden ${n} porque ya llegó parte de la mercancía. Si el resto no va a llegar, ciérrela.`);
    expect((await bod.post(`/api/ordenes-compra/${n}/cierre`).send({ motivo: 'El proveedor no tiene más' })).status).toBe(403);
    expect((await admin.post(`/api/ordenes-compra/${n}/cierre`).send({ motivo: '' })).body.mensaje).toBe('Explique el motivo del cierre (al menos 5 letras).');
    expect((await admin.post(`/api/ordenes-compra/${n}/cierre`).send({ motivo: 'El proveedor no tiene más' })).body.mensaje).toBe(`Orden ${n} cerrada. Lo que faltaba ya no se espera.`);
    expect(await orden(n, admin)).toMatchObject({ estado: 'CERRADA', cerradoPor: 'admin', motivoCierre: 'El proveedor no tiene más', puedeRecibir: false });
    expect((await orden(n)).lineas[0]).toMatchObject({ recibida: 4, pendiente: 0 });
    expect((await stock('P004')).porRecibir).toBe(0);
    expect(await ultimaAuditoria('Orden de compra cerrada')).toMatchObject({ objeto: n, detalle: 'Motivo: El proveedor no tiene más · Sin recibir: P004 × 6' });
    expect((await recibir(admin, { orden: n, lineas: [{ codigo: 'P004', cantidad: 1 }] })).body.mensaje).toBe(`La orden ${n} está cerrada: ya no se espera su mercancía. Si llegó algo, regístrelo como compra directa.`);
  });

  it('un proveedor con órdenes abiertas no se puede inactivar', async () => {
    await nuevaEnviada({ proveedor: prvB, lineas: [{ codigo: 'P002', cantidad: 1, costo: 1 }] });
    const r = await admin.patch(`/api/proveedores/${prvB}/estado`).send({ activo: false });
    expect(r.body.mensaje).toBe('El proveedor aún tiene 2 órdenes de compra sin terminar. Primero hay que recibirlas, cerrarlas o anularlas.');
  });
});

describe('Compra directa', () => {
  it('sin orden: proveedor, bodega y costo de cada producto', async () => {
    const r = await recibir(bod, { proveedor: prvA, documento: 'REM-5', lineas: [{ codigo: 'P002', cantidad: 3, costo: 26000 }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ orden: '', estadoOrden: null, mensaje: `Compra directa ${r.body.numero} registrada en PRINCIPAL.` });
    expect(await stock('P002')).toMatchObject({ cantidad: 3 });
    const det = (await ver.get('/api/recepciones/' + r.body.numero)).body.recepcion;
    expect(det).toMatchObject({ directa: true, orden: '', proveedor: { nombre: 'Distribuidora Uno' }, bodega: { codigo: 'PRINCIPAL' }, documento: 'REM-5', valor: 78000, registradoPor: 'bodega1' });
    expect(det.lineas).toEqual([{ codigo: 'P002', nombre: 'Guantes de nitrilo', unidad: 'Cajas', cantidad: 3, costo: 26000, subtotal: 78000 }]);
    expect(await ultimaAuditoria('Mercancía recibida')).toMatchObject({ detalle: 'Compra directa · Distribuidora Uno · PRINCIPAL · P002 × 3 · Doc. REM-5' });
  });

  it.each([
    [{ lineas: [{ codigo: 'P002', cantidad: 1, costo: 1 }] }, 400, 'Elija el proveedor de la compra.'],
    [{ proveedor: 'PRV', lineas: [{ codigo: 'P002', cantidad: 1, costo: 1 }] }, 404, 'Ese proveedor no existe. Elija uno de la lista.'],
    [{ proveedor: 'PRV_A', lineas: [{ codigo: 'P002', cantidad: 1 }] }, 400, 'Escriba el costo de cada unidad de P002.'],
    [{ proveedor: 'PRV_A', bodega: 'NORTE', lineas: [{ codigo: 'P002', cantidad: 1, costo: 1 }] }, 400, 'No tiene asignada la bodega NORTE para recibir compras. Pida a un administrador que se la asigne en Usuarios.'],
    [{ proveedor: 'PRV_A', lineas: [{ codigo: 'VIEJO', cantidad: 1, costo: 1 }] }, 400, 'El producto VIEJO está inactivo, así que no se puede usar. Actívelo de nuevo primero.'],
    [{ proveedor: 'PRV_A', lineas: [{ codigo: 'NADA', cantidad: 1, costo: 1 }] }, 404, 'No hay ningún producto con el código NADA. Revise el código o créelo primero.']
  ])('rechaza %o', async (datos, estado, mensaje) => {
    // prvA se conoce solo después de crear el proveedor: 'PRV_A' lo reemplaza al ejecutar
    const cuerpo: Record<string, unknown> = { ...datos };
    if (cuerpo.proveedor === 'PRV_A') cuerpo.proveedor = prvA;
    const r = await recibir(bod, cuerpo);
    expect(r.status).toBe(estado);
    expect(r.body.mensaje).toBe(mensaje);
  });

  it('lista las recepciones con filtros', async () => {
    const lista = async (q: string) => (await ver.get('/api/recepciones?' + q)).body.recepciones as { numero: string; orden: string; directa: boolean }[];
    const todas = await lista('');
    expect(todas.length).toBeGreaterThanOrEqual(5);
    expect((await lista('tipo=DIRECTAS')).every((x) => x.directa)).toBe(true);
    expect((await lista('tipo=orden')).every((x) => !x.directa)).toBe(true);
    expect((await lista('orden=OC-000001')).map((x) => x.numero)).toEqual(['R-000003', 'R-000001']);
    expect((await lista('bodega=NORTE')).length).toBe(1);
    expect((await lista('proveedor=' + prvB)).length).toBe(0);
    expect((await lista('desde=2026-11-21')).length).toBe(0);
    expect((await ver.get('/api/recepciones?tipo=OTRA')).body.mensaje).toBe('Elija si quiere ver las recepciones de órdenes o las compras directas.');
    expect((await ver.get('/api/recepciones/R-999999')).status).toBe(404);
    expect((await ver.get('/api/recepciones/abc')).status).toBe(404);
  });
});

describe('Concurrencia', () => {
  it('cinco recepciones simultáneas de 3 sobre una línea de 10: entran exactamente 3', async () => {
    const n = await nuevaEnviada({ lineas: [{ codigo: 'P003', cantidad: 10, costo: 100 }] });
    const rs = await Promise.all(Array.from({ length: 5 }, () => recibir(admin, { orden: n, lineas: [{ codigo: 'P003', cantidad: 3 }] })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(3);
    expect(rs.filter((r) => r.body.mensaje === 'De P003 solo faltan 1. No puede recibir 3: corrija la cantidad.')).toHaveLength(2);
    expect((await orden(n)).lineas[0]).toMatchObject({ recibida: 9, pendiente: 1 });
  });

  it('dos recepciones simultáneas de todo lo pendiente: solo una entra', async () => {
    const n = await nuevaEnviada({ lineas: [{ codigo: 'P001', cantidad: 2, costo: 100 }] });
    const rs = await Promise.all([1, 2].map(() => recibir(admin, { orden: n, lineas: [{ codigo: 'P001', cantidad: 2 }] })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await orden(n)).estado).toBe('RECIBIDA');
  });

  it('recibir y anular a la vez: solo gana uno', async () => {
    const n = await nuevaEnviada({ lineas: [{ codigo: 'P001', cantidad: 2, costo: 100 }] });
    const [rec, anu] = await Promise.all([
      recibir(admin, { orden: n, lineas: [{ codigo: 'P001', cantidad: 1 }] }),
      admin.post(`/api/ordenes-compra/${n}/anulacion`).send({ motivo: 'Prueba de concurrencia' })
    ]);
    expect([rec.status === 201, anu.status === 200].filter(Boolean)).toHaveLength(1);
    expect((await orden(n)).estado).toBe(rec.status === 201 ? 'PARCIAL' : 'ANULADA');
  });

  it('cinco órdenes creadas a la vez reciben números distintos y seguidos', async () => {
    const rs = await Promise.all(Array.from({ length: 5 }, () => crearOrden()));
    const nums = rs.map((r) => Number(String(r.body.numero).slice(3))).sort((a, b) => a - b);
    expect(new Set(nums).size).toBe(5);
    expect(nums[4] - nums[0]).toBe(4);
  });
});

describe('Separación entre empresas', () => {
  it('no se ven ni se usan proveedores u órdenes de otra empresa', async () => {
    await e.sql("INSERT INTO empresas (nombre) VALUES ('Empresa de compras dos')");
    const [e2] = await e.sql<{ id: number }>("SELECT id_empresa AS id FROM empresas WHERE nombre = 'Empresa de compras dos'");
    await e.sql("INSERT INTO proveedores (id_empresa, nombre) VALUES (?, 'Proveedor ajeno')", [e2.id]);
    const [p] = await e.sql<{ id: number }>("SELECT id_proveedor AS id FROM proveedores WHERE nombre = 'Proveedor ajeno'");
    expect((await ver.get('/api/proveedores')).body.proveedores.map((x: { nombre: string }) => x.nombre)).not.toContain('Proveedor ajeno');
    expect((await crearOrden({ proveedor: p.id })).status).toBe(404);
    expect((await admin.put(`/api/proveedores/${p.id}`).send({ nombre: 'Robado' })).status).toBe(404);
    expect((await recibir(admin, { proveedor: p.id, lineas: [{ codigo: 'P001', cantidad: 1, costo: 1 }] })).status).toBe(404);
  });
});

describe('Integridad y respaldo', () => {
  it('la validación de integridad no encuentra problemas', async () => {
    expect((await admin.get('/api/sistema/integridad')).body.errores).toEqual([]);
  });

  it('el respaldo incluye las compras y se restaura igual (los disparadores no lo impiden)', async () => {
    const { archivo } = expectOk(await (await e.agente('plataforma')).post('/api/respaldos'), 201).body;
    await restaurarRespaldo(path.join(e.cfg.rutaRespaldos, archivo), entorno.bdRestauracion);
    const c = await migrar.conectar(entorno, entorno.bdRestauracion);
    try {
      for (const t of ['proveedores', 'ordenes_compra', 'ordenes_compra_detalle', 'recepciones', 'recepciones_detalle', 'movimientos']) {
        const [[a]] = await e.deps.pool.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM `' + t + '`');
        const [[b]] = await c.query<mysql.RowDataPacket[]>('SELECT COUNT(*) AS n FROM `' + t + '`');
        expect(Number(b.n), t).toBe(Number(a.n));
      }
      const consulta = 'SELECT estado, COUNT(*) AS n FROM ordenes_compra GROUP BY estado ORDER BY estado';
      const [antes] = await e.deps.pool.query<mysql.RowDataPacket[]>(consulta);
      const [despues] = await c.query<mysql.RowDataPacket[]>(consulta);
      expect(despues).toEqual(antes);
      expect(antes.map((x) => x.estado)).toEqual(expect.arrayContaining(['BORRADOR', 'ENVIADA', 'PARCIAL', 'RECIBIDA', 'CERRADA', 'ANULADA']));
      const pendiente = 'SELECT COALESCE(SUM(pendiente), 0) AS n FROM v_compras_pendientes';
      const [[pa]] = await e.deps.pool.query<mysql.RowDataPacket[]>(pendiente);
      const [[pb]] = await c.query<mysql.RowDataPacket[]>(pendiente);
      expect(Number(pb.n)).toBe(Number(pa.n));
    } finally {
      await c.end();
    }
  });

  it('detecta una recepción sin su ingreso y una orden ENVIADA que ya tiene recepciones', async () => {
    const [u] = await e.sql<{ id: number }>("SELECT id_usuario AS id FROM usuarios WHERE usuario = 'admin'");
    const [b] = await e.sql<{ id: number }>("SELECT id_bodega AS id FROM bodegas WHERE codigo = 'PRINCIPAL' AND id_empresa = 1");
    const [p] = await e.sql<{ id: number }>("SELECT id_producto AS id FROM productos WHERE codigo = 'P001' AND id_empresa = 1");
    await e.sql("INSERT INTO recepciones (id_empresa, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, ?, ?, ?, ?)", [prvA, b.id, FECHA, u.id]);
    const [rec] = await e.sql<{ id: number }>('SELECT MAX(id_recepcion) AS id FROM recepciones');
    await e.sql('INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 1, 10)', [rec.id, p.id]);
    const n = await nuevaEnviada({ lineas: [{ codigo: 'P001', cantidad: 2, costo: 100 }] });
    const [o] = await e.sql<{ id: number }>('SELECT id_orden AS id FROM ordenes_compra WHERE numero = ? AND id_empresa = 1', [Number(n.slice(3))]);
    await e.sql("INSERT INTO recepciones (id_empresa, id_orden, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, ?, ?, ?, ?, ?)", [o.id, prvA, b.id, FECHA, u.id]);
    const errores = (await admin.get('/api/sistema/integridad')).body.errores as string[];
    expect(errores).toContain(`En la recepción R-${String(rec.id).padStart(6, '0')} no cuadran los productos recibidos con sus entradas. Avise al soporte técnico.`);
    expect(errores).toContain(`La orden ${n} está enviada pero tiene recepciones. Avise al soporte técnico.`);
  });

  it('avisa las órdenes con la fecha esperada vencida', async () => {
    const avisos = (await admin.get('/api/sistema/integridad')).body.avisos as string[];
    expect(avisos.some((a) => /atrasada/.test(a))).toBe(false);
    await nuevaEnviada({ fechaEsperada: FECHA });
    const avisos2 = (await admin.get('/api/sistema/integridad')).body.avisos as string[];
    expect(avisos2.some((a) => /orden de compra atrasada|órdenes de compra atrasadas/.test(a))).toBe(true);
  });
});
