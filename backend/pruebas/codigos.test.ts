// Códigos de barras de los productos, identificación de lo que lee el escáner y códigos internos.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type TestAgent from 'supertest/lib/agent.js';
import {
  codigoInterno, digitoGtin, gtinValido, leerCodigoBarras, leerValorEscaneado, numeroInterno
} from '../src/modulos/codigos_barras.js';
import { cargarDemo, crearEntorno, expectOk, type Entorno } from './ayuda.js';

describe('Reglas de los códigos de barras (sin base de datos)', () => {
  it('calcula el dígito de verificación GS1 de EAN-13, EAN-8, UPC-A y GTIN-14', () => {
    expect(digitoGtin('770200400350')).toBe(8); // EAN-13 7702004003508
    expect(digitoGtin('9638507')).toBe(4);      // EAN-8 96385074
    expect(digitoGtin('03600029145')).toBe(2);  // UPC-A 036000291452
    expect(digitoGtin('1001234567890')).toBe(2); // GTIN-14 10012345678902
    expect(digitoGtin('200900000001')).toBe(8); // el de los datos de prueba
  });
  it('reconoce los GTIN válidos e inválidos', () => {
    expect(['7702004003508', '96385074', '036000291452', '10012345678902'].every(gtinValido)).toBe(true);
    expect(['7702004003509', '96385075', '12345', 'ABC'].some(gtinValido)).toBe(false);
  });
  it('valida lo que llega del formulario', () => {
    expect(leerCodigoBarras('  7702004003508 ')).toBe('7702004003508');
    expect(leerCodigoBarras('')).toBeNull();
    expect(leerCodigoBarras(undefined)).toBeNull();
    expect(leerCodigoBarras('ABC-123/x')).toBe('ABC-123/x');
    expect(leerCodigoBarras('12345')).toBe('12345'); // pocos dígitos: Code 128
    expect(() => leerCodigoBarras('7702004003509')).toThrow(/último número del código de barras/);
    expect(() => leerCodigoBarras('Código')).toThrow(/letras sin tilde/);
    expect(() => leerCodigoBarras('A'.repeat(65))).toThrow(/64 caracteres/);
  });
  it('arma los códigos internos con el prefijo 2009 y los reconoce', () => {
    expect(codigoInterno(1)).toBe('2009000000018');
    expect(codigoInterno(31)).toBe('2009000000315');
    expect(gtinValido(codigoInterno(99_999_999))).toBe(true);
    expect(numeroInterno('2009000000315')).toBe(31);
    expect(numeroInterno('7702004003508')).toBeNull();
    expect(numeroInterno('2009000000316')).toBeNull(); // dígito de verificación errado
    expect(() => codigoInterno(0)).toThrow();
    expect(() => codigoInterno(100_000_000)).toThrow();
  });
  it('lee la dirección del QR de una etiqueta y las variantes de UPC/EAN', () => {
    expect(leerValorEscaneado('https://qaso.ejemplo.co/productos/P001').codigoQr).toBe('P001');
    expect(leerValorEscaneado('http://127.0.0.1:5173/productos/caja%2012?x=1').codigoQr).toBe('CAJA 12');
    expect(leerValorEscaneado('https://qaso.ejemplo.co/app/productos/P-9/').codigoQr).toBe('P-9');
    expect(leerValorEscaneado('https://otro.sitio/compras/1').codigoQr).toBeNull();
    expect(leerValorEscaneado('https://x/productos/%E0%A4%A').codigoQr).toBeNull(); // codificación rota
    expect(leerValorEscaneado('036000291452').barras).toEqual(['036000291452', '0036000291452']);
    expect(leerValorEscaneado('0036000291452').barras).toEqual(['0036000291452', '036000291452']);
    expect(leerValorEscaneado(' p001 ').codigo).toBe('P001');
  });
});

let e: Entorno;
let admin: TestAgent, bod: TestAgent, ver: TestAgent;
beforeAll(async () => {
  e = await crearEntorno();
  [admin, bod, ver] = await Promise.all([e.agente('admin'), e.agente('bodega1'), e.agente('ver1')]);
  await cargarDemo(admin); // P001 a P004, sin código de barras
});
afterAll(async () => { await e?.cerrar(); });

const ficha = async (codigo: string) => (await ver.get('/api/productos/' + codigo)).body.producto;
const escanear = (valor: string, ag: TestAgent = ver) => ag.get('/api/productos/escaneo').query({ valor });
const editar = (codigo: string, cambios: Record<string, unknown>) =>
  admin.put('/api/productos/' + codigo).send({ nombre: 'Tornillo 1/4"', unidad: 'Unidades', grupo: 'Repuestos', stockMin: 2, ...cambios });

describe('Código de barras de un producto', () => {
  it('se registra al crear el producto (también un usuario BODEGA) y sale en la ficha, la búsqueda y el inventario', async () => {
    expectOk(await bod.post('/api/productos').send({ codigo: 'P010', nombre: 'Café molido', codigoBarras: ' 7702004003508 ' }), 201);
    expect(await ficha('P010')).toMatchObject({ codigo: 'P010', codigoBarras: '7702004003508' });
    expect((await ver.get('/api/productos?texto=café')).body.productos[0].codigoBarras).toBe('7702004003508');
    expect((await ver.get('/api/stock')).body.productos.find((p: { codigo: string }) => p.codigo === 'P010').codigoBarras).toBe('7702004003508');
    expect((await ficha('P001')).codigoBarras).toBe('');
    const aud = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Producto creado' AND objeto = 'P010'");
    expect(aud[0].detalle).toBe('Café molido · Código de barras 7702004003508');
  });
  it('rechaza un dígito de verificación errado y caracteres no válidos', async () => {
    const r = await admin.post('/api/productos').send({ codigo: 'P011', nombre: 'Azúcar', codigoBarras: '7702004003509' });
    expect(r.status).toBe(400);
    expect(r.body.mensaje).toMatch(/último número del código de barras/);
    expect((await admin.post('/api/productos').send({ codigo: 'P011', nombre: 'Azúcar', codigoBarras: 'Ñandú' })).status).toBe(400);
  });
  it('no se repite en la empresa ni puede ser el código de otro producto (y al revés)', async () => {
    let r = await admin.post('/api/productos').send({ codigo: 'P011', nombre: 'Azúcar', codigoBarras: '7702004003508' });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('Ese código de barras ya lo tiene el producto P010. Revise que sea el producto correcto.');
    r = await admin.post('/api/productos').send({ codigo: 'P011', nombre: 'Azúcar', codigoBarras: 'p002' });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('Ese código de barras es el código del producto P002. Use otro.');
    r = await admin.post('/api/productos').send({ codigo: '7702004003508', nombre: 'Azúcar' });
    expect(r.status).toBe(409);
    expect(r.body.mensaje).toBe('Ese código ya es el código de barras del producto P010. Use otro.');
    // Igual a su propio código sí se permite (hay negocios que usan el EAN como código)
    expectOk(await admin.post('/api/productos').send({ codigo: '96385074', nombre: 'Sal', codigoBarras: '96385074' }), 201);
  });
  it('el ADMIN lo cambia o lo quita al editar; sin el campo no cambia; queda en la auditoría', async () => {
    expectOk(await editar('P001', { codigoBarras: '036000291452' }));
    expect((await ficha('P001')).codigoBarras).toBe('036000291452');
    expectOk(await editar('P001', { nombre: 'Tornillo 1/4" galvanizado', codigoBarras: undefined }));
    expect(await ficha('P001')).toMatchObject({ nombre: 'Tornillo 1/4" galvanizado', codigoBarras: '036000291452' });
    expectOk(await editar('P001', { codigoBarras: '' }));
    expect((await ficha('P001')).codigoBarras).toBe('');
    const aud = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Producto editado' AND objeto = 'P001' ORDER BY id_evento");
    expect(aud.map((a) => a.detalle)).toEqual([
      'código de barras: (ninguno) → 036000291452',
      'nombre: Tornillo 1/4" → Tornillo 1/4" galvanizado',
      'nombre: Tornillo 1/4" galvanizado → Tornillo 1/4"; código de barras: 036000291452 → (ninguno)'
    ]);
    expect((await editar('P001', { nombre: 'Tornillo 1/4"', codigoBarras: '7702004003508' })).status).toBe(409);
    expect((await bod.put('/api/productos/P002').send({ nombre: 'x', unidad: 'Cajas', grupo: 'General', codigoBarras: '96385074' })).status).toBe(403);
  });
});

describe('Lo que lee el escáner', () => {
  beforeAll(async () => { expectOk(await editar('P001', { nombre: 'Tornillo 1/4"', codigoBarras: '036000291452' })); });

  it('reconoce el código de barras, el código del producto y el QR de la etiqueta (todos los roles)', async () => {
    let r = expectOk(await escanear('7702004003508'));
    expect(r.body).toEqual({ ok: true, coincidencia: 'BARRAS', producto: { codigo: 'P010', codigoBarras: '7702004003508', nombre: 'Café molido', unidad: 'Unidades', grupo: 'General', activo: true } });
    r = expectOk(await escanear('p004', bod));
    expect(r.body).toMatchObject({ coincidencia: 'CODIGO', producto: { codigo: 'P004', codigoBarras: '' } });
    r = expectOk(await escanear('https://inventario.ejemplo.co/productos/P003', admin));
    expect(r.body).toMatchObject({ coincidencia: 'QR', producto: { codigo: 'P003' } });
  });
  it('un lector que agrega o quita el 0 inicial de UPC-A también se reconoce', async () => {
    expect(expectOk(await escanear('0036000291452')).body.producto.codigo).toBe('P001');
  });
  it('responde 404 si no existe, 400 si llega vacío, y avisa si el producto está inactivo', async () => {
    expect((await escanear('7790001000001')).status).toBe(404);
    expect((await escanear('https://x.co/productos/NOEXISTE')).status).toBe(404);
    expect((await escanear('   ')).status).toBe(400);
    expectOk(await admin.patch('/api/productos/P010/estado').send({ activo: false }));
    expect(expectOk(await escanear('7702004003508')).body.producto.activo).toBe(false);
    expectOk(await admin.patch('/api/productos/P010/estado').send({ activo: true }));
  });
  it('requiere sesión', async () => {
    expect((await e.http().get('/api/productos/escaneo').query({ valor: 'P001' })).status).toBe(401);
  });
});

describe('Código interno', () => {
  it('el ADMIN lo genera para un producto sin código y queda en la auditoría', async () => {
    const r = expectOk(await admin.post('/api/productos/P002/codigo-interno'), 201);
    expect(r.body).toMatchObject({ ok: true, codigoBarras: '2009000000018', mensaje: 'Código de barras 2009000000018 asignado al producto P002.' });
    expect((await ficha('P002')).codigoBarras).toBe('2009000000018');
    expect(expectOk(await escanear('2009000000018')).body.producto.codigo).toBe('P002');
    const aud = await e.sql<{ detalle: string }>("SELECT detalle FROM auditoria WHERE accion = 'Código de barras interno generado' AND objeto = 'P002'");
    expect(aud[0].detalle).toBe('Guantes de nitrilo · 2009000000018');
  });
  it('salta los números que ya están en uso (por ejemplo, escritos a mano)', async () => {
    expectOk(await admin.put('/api/productos/P004').send({ nombre: 'Disco de corte', unidad: 'Unidades', grupo: 'Consumibles', stockMin: 5, codigoBarras: codigoInterno(7) }));
    expect(expectOk(await admin.post('/api/productos/P003/codigo-interno'), 201).body.codigoBarras).toBe(codigoInterno(8));
  });
  it('no reemplaza un código que ya existe, no aplica a inactivos y solo lo hace el ADMIN', async () => {
    expect((await admin.post('/api/productos/P001/codigo-interno')).status).toBe(409);
    expect((await bod.post('/api/productos/P010/codigo-interno')).status).toBe(403);
    expect((await admin.post('/api/productos/NOEXISTE/codigo-interno')).status).toBe(404);
    expectOk(await admin.post('/api/productos').send({ codigo: 'P020', nombre: 'Inactivo' }), 201);
    expectOk(await admin.patch('/api/productos/P020/estado').send({ activo: false }));
    expect((await admin.post('/api/productos/P020/codigo-interno')).status).toBe(400);
  });
  it('20 generaciones simultáneas dan 20 códigos distintos y consecutivos', async () => {
    for (let i = 0; i < 20; i++) expectOk(await admin.post('/api/productos').send({ codigo: 'S' + String(i).padStart(2, '0'), nombre: 'Simultáneo ' + i }), 201);
    const respuestas = await Promise.all(Array.from({ length: 20 }, (_, i) => admin.post(`/api/productos/S${String(i).padStart(2, '0')}/codigo-interno`)));
    respuestas.forEach((r) => expectOk(r, 201));
    const codigos = respuestas.map((r) => r.body.codigoBarras as string).sort();
    expect(new Set(codigos).size).toBe(20);
    expect(codigos).toEqual(Array.from({ length: 20 }, (_, i) => codigoInterno(9 + i)));
  });
  it('cada empresa tiene su propio contador', async () => {
    const [[f]] = await e.deps.pool.query("SELECT ultimo FROM consecutivos WHERE id_empresa = 1 AND documento = 'CODIGO_INTERNO'") as unknown as [[{ ultimo: number }]];
    expect(f.ultimo).toBe(28);
  });
});
