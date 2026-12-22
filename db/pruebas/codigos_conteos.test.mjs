// Códigos de barras y conteo físico (migración 009).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, conectarApp, datosBase, insertar, movimiento, uno } from './ayuda.mjs';

let c, d;
beforeAll(async () => {
  c = await baseNueva();
  d = await datosBase(c);
});
afterAll(async () => { await c?.end(); });

const barras = (id, valor) => c.query('UPDATE productos SET codigo_barras = ? WHERE id_producto = ?', [valor, id]);

describe('Formato del código de barras', () => {
  it('acepta EAN-13, Code 128 con letras y símbolos, y espacios internos', async () => {
    for (const v of ['7702004003508', 'ABC-123/x.9', 'CAJA 12 UND', '!', 'A'.repeat(64)]) {
      await expect(barras(d.p1, v)).resolves.toBeDefined();
    }
  });
  it('rechaza espacios al principio o al final, caracteres no ASCII y más de 64', async () => {
    for (const v of [' 7702004003508', '7702004003508 ', 'Código', 'CAJA\t12', 'A'.repeat(65)]) {
      await expect(barras(d.p1, v), v).rejects.toThrow(/ck_prd_barras|too long/);
    }
  });
  it('vacío (NULL) sigue permitido para varios productos', async () => {
    await barras(d.p1, null);
    await barras(d.p2, null);
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM productos WHERE id_empresa = 1 AND codigo_barras IS NULL')).n).toBe(2);
  });
  it('dos empresas pueden usar el mismo código; una empresa no lo repite', async () => {
    await barras(d.p1, '2009000000018');
    await barras(d.p3, '2009000000018');
    await expect(barras(d.p2, '2009000000018')).rejects.toThrow(/uq_prd_barras/);
  });
});

describe('Contadores nuevos', () => {
  it('el contador acepta CONTEO y CODIGO_INTERNO', async () => {
    await c.query("INSERT INTO consecutivos (id_empresa, documento, ultimo) VALUES (1, 'CODIGO_INTERNO', 5)");
    expect((await uno(c, "SELECT ultimo FROM consecutivos WHERE id_empresa = 1 AND documento = 'CODIGO_INTERNO'")).ultimo).toBe(5);
    await expect(c.query("INSERT INTO consecutivos (id_empresa, documento, ultimo) VALUES (1, 'OTRO', 1)")).rejects.toThrow(/documento/);
  });
});

describe('Conteos físicos', () => {
  const abrir = (e = d.e1, b = d.b1, u = d.u1) =>
    insertar(c, 'INSERT INTO conteos (id_empresa, id_bodega, bodega_abierta, id_usuario) VALUES (?, ?, ?, ?)', [e, b, b, u]);
  const linea = (conteo, producto, cantidad, e = d.e1, u = d.u1) =>
    c.query('INSERT INTO conteos_detalle (id_empresa, id_conteo, id_producto, cantidad, lecturas, id_usuario) VALUES (?, ?, ?, ?, 1, ?)', [e, conteo, producto, cantidad, u]);
  const aplicar = (id) => c.query("UPDATE conteos SET estado = 'APLICADO', bodega_abierta = NULL, id_usuario_aplica = ?, aplicado_en = NOW() WHERE id_conteo = ?", [d.u1, id]);
  let k1;

  it('cada empresa numera sus conteos desde 1', async () => {
    k1 = await abrir();
    const k2 = await abrir(d.e1, d.b1n);
    const k3 = await abrir(d.e2, d.b2, d.u2);
    const [filas] = await c.query('SELECT id_conteo AS id, numero FROM conteos WHERE id_conteo IN (?, ?, ?) ORDER BY id_conteo', [k1, k2, k3]);
    expect(filas.map((f) => f.numero)).toEqual([1, 2, 1]);
  });
  it('solo hay un conteo abierto por bodega', async () => {
    await expect(abrir()).rejects.toThrow(/uq_cnt_abierto/);
  });
  it('bodega_abierta debe coincidir con el estado', async () => {
    await expect(c.query('INSERT INTO conteos (id_empresa, id_bodega, bodega_abierta, id_usuario) VALUES (1, ?, NULL, ?)', [d.b1, d.u1])).rejects.toThrow(/ck_cnt_abierta/);
    await expect(c.query("UPDATE conteos SET estado = 'ANULADO', id_usuario_anula = ?, anulado_en = NOW(), motivo_anulacion = 'Prueba de estado' WHERE id_conteo = ?", [d.u1, k1])).rejects.toThrow(/ck_cnt_abierta/);
  });
  it('no se mezclan empresas: un conteo de la empresa 1 no cuenta productos de la empresa 2', async () => {
    await expect(linea(k1, d.p3, 5)).rejects.toThrow(/fk_cntd_producto/);
  });
  it('la cantidad contada es 0 o mayor', async () => {
    await expect(linea(k1, d.p1, -1)).rejects.toThrow(/ck_cntd_cantidad/);
    await linea(k1, d.p2, 0);
    await linea(k1, d.p1, 7);
  });
  it('mientras está abierto, las líneas se cambian y se quitan', async () => {
    await c.query('UPDATE conteos_detalle SET cantidad = 8, lecturas = lecturas + 1 WHERE id_conteo = ? AND id_producto = ?', [k1, d.p1]);
    await c.query('DELETE FROM conteos_detalle WHERE id_conteo = ? AND id_producto = ?', [k1, d.p2]);
    expect((await uno(c, 'SELECT cantidad, lecturas FROM conteos_detalle WHERE id_conteo = ?', [k1]))).toEqual({ cantidad: '8.00', lecturas: 2 });
  });
  it('el ajuste de un conteo debe ser de su bodega, de un producto contado y con motivo Conteo físico', async () => {
    const ajuste = { tipo: 'AJUSTE_POSITIVO', cantidad: 8, motivo: 'Conteo físico', stock_resultante: 8, id_conteo: k1 };
    await expect(movimiento(c, d, { ...ajuste, id_bodega: d.b1n })).rejects.toThrow(/bodega del ajuste/);
    await expect(movimiento(c, d, { ...ajuste, motivo: 'Daño' })).rejects.toThrow(/motivo Conteo/);
    await expect(movimiento(c, d, { ...ajuste, id_producto: d.p2 })).rejects.toThrow(/no está en el conteo/);
    await expect(movimiento(c, d, { ...ajuste, tipo: 'INGRESO' })).rejects.toThrow(/ck_mov_conteo/);
    await movimiento(c, d, ajuste);
    await expect(movimiento(c, d, ajuste)).rejects.toThrow(/ya tiene su ajuste/);
  });
  it('un conteo sin productos no se aplica', async () => {
    const vacio = (await uno(c, 'SELECT id_conteo AS id FROM conteos WHERE id_empresa = 1 AND id_bodega = ?', [d.b1n])).id;
    await expect(aplicar(vacio)).rejects.toThrow(/sin productos/);
  });
  it('aplicado, ni el conteo ni sus líneas cambian', async () => {
    await c.query('UPDATE conteos_detalle SET stock_sistema = 0 WHERE id_conteo = ?', [k1]);
    await aplicar(k1);
    await expect(c.query('UPDATE conteos_detalle SET cantidad = 1 WHERE id_conteo = ?', [k1])).rejects.toThrow(/no se pueden cambiar/);
    await expect(c.query('DELETE FROM conteos_detalle WHERE id_conteo = ?', [k1])).rejects.toThrow(/no se pueden quitar/);
    await expect(c.query("UPDATE conteos SET observaciones = 'x' WHERE id_conteo = ?", [k1])).rejects.toThrow(/no se puede modificar/);
    // Ya no está abierto: la bodega puede tener un conteo nuevo
    await expect(abrir()).resolves.toBeGreaterThan(0);
  });
  it('se anula con fecha, usuario y motivo de al menos 5 caracteres', async () => {
    const k = (await uno(c, "SELECT id_conteo AS id FROM conteos WHERE id_empresa = 1 AND id_bodega = ? AND estado = 'ABIERTO'", [d.b1])).id;
    const anular = (motivo) => c.query("UPDATE conteos SET estado = 'ANULADO', bodega_abierta = NULL, id_usuario_anula = ?, anulado_en = NOW(), motivo_anulacion = ? WHERE id_conteo = ?", [d.u1, motivo, k]);
    await expect(anular('no')).rejects.toThrow(/ck_cnt_anulado/);
    await anular('Se contó la bodega equivocada');
    await expect(c.query("UPDATE conteos SET estado = 'ABIERTO', bodega_abierta = id_bodega, id_usuario_anula = NULL, anulado_en = NULL, motivo_anulacion = NULL WHERE id_conteo = ?", [k])).rejects.toThrow(/no se puede modificar/);
  });
  it('el número, la bodega y el autor no cambian, y los conteos nunca se borran', async () => {
    const k = (await uno(c, "SELECT id_conteo AS id FROM conteos WHERE id_empresa = 1 AND id_bodega = ? AND estado = 'ABIERTO'", [d.b1n])).id;
    await expect(c.query('UPDATE conteos SET numero = 99 WHERE id_conteo = ?', [k])).rejects.toThrow(/no se pueden cambiar/);
    await expect(c.query('UPDATE conteos SET id_bodega = ?, bodega_abierta = ? WHERE id_conteo = ?', [d.b1, d.b1, k])).rejects.toThrow(/no se pueden cambiar/);
    await expect(c.query('DELETE FROM conteos WHERE id_conteo = ?', [k])).rejects.toThrow(/no se pueden borrar/);
  });
  it('la aplicación (qaso_app) puede trabajar con los conteos pero no borrarlos', async () => {
    const app = await conectarApp();
    try {
      const [[f]] = await app.query('SELECT COUNT(*) AS n FROM conteos');
      expect(f.n).toBeGreaterThan(0);
      await expect(app.query('DELETE FROM conteos WHERE id_empresa = 1')).rejects.toThrow(/no se pueden borrar/);
    } finally {
      await app.end();
    }
  });
});
