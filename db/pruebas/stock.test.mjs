import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, datosBase, movimiento, insertar } from './ayuda.mjs';

let c, d;
beforeAll(async () => {
  c = await baseNueva();
  d = await datosBase(c);
  // Producto A en PRINCIPAL: +100 ingreso, -30 salida, +5 ajuste, -2 ajuste, traslado de 20 a NORTE
  await movimiento(c, d, { tipo: 'INGRESO', cantidad: 100, stock_resultante: 100 });
  await movimiento(c, d, { tipo: 'SALIDA', cantidad: 30, stock_resultante: 70 });
  await movimiento(c, d, { tipo: 'AJUSTE_POSITIVO', cantidad: 5, motivo: 'Conteo físico', stock_resultante: 75 });
  await movimiento(c, d, { tipo: 'AJUSTE_NEGATIVO', cantidad: 2, motivo: 'Daño', stock_resultante: 73 });
  const t = await insertar(c, "INSERT INTO traslados (id_empresa, id_bodega_origen, id_bodega_destino, fecha, id_usuario) VALUES (1, ?, ?, '2026-11-03', ?)", [d.b1, d.b1n, d.u1]);
  await movimiento(c, d, { tipo: 'TRASLADO_SALIDA', cantidad: 20, id_traslado: t, stock_resultante: 53 });
  await movimiento(c, d, { tipo: 'TRASLADO_ENTRADA', cantidad: 20, id_bodega: d.b1n, id_traslado: t, stock_resultante: 20 });
  await c.query("UPDATE traslados SET estado = 'RECIBIDO', recibido_en = '2026-11-03 15:00:00', id_usuario_recibe = ? WHERE id_traslado = ?", [d.u1, t]);
  // Producto A en NORTE: -7.25 salida
  await movimiento(c, d, { tipo: 'SALIDA', cantidad: 7.25, id_bodega: d.b1n, stock_resultante: 12.75 });
  // Producto de la empresa dos (mismo código A001): +40
  await movimiento(c, d, { id_empresa: d.e2, id_bodega: d.b2, id_producto: d.p3, id_usuario: d.u2, cantidad: 40, stock_resultante: 40 });
});
afterAll(async () => { await c?.end(); });

describe('Vista v_stock (por bodega)', () => {
  it('suma entradas y resta salidas, ajustes y traslados en cada bodega', async () => {
    const [filas] = await c.query('SELECT id_bodega, stock FROM v_stock WHERE id_empresa = 1 AND id_producto = ? ORDER BY id_bodega', [d.p1]);
    expect(filas).toEqual([{ id_bodega: d.b1, stock: '53.00' }, { id_bodega: d.b1n, stock: '12.75' }]);
  });
  it('coincide con el saldo resultante del último movimiento de cada bodega', async () => {
    const [filas] = await c.query(
      'SELECT s.id_bodega, s.stock, (SELECT m.stock_resultante FROM movimientos m WHERE m.id_empresa = s.id_empresa AND m.id_producto = s.id_producto ' +
      'AND m.id_bodega = s.id_bodega ORDER BY m.id_movimiento DESC LIMIT 1) AS ultimo FROM v_stock s WHERE s.id_producto = ?', [d.p1]);
    filas.forEach((f) => expect(f.stock).toBe(f.ultimo));
  });
  it('no mezcla el stock de empresas distintas aunque el código sea el mismo', async () => {
    const [filas] = await c.query('SELECT id_empresa, stock FROM v_stock WHERE id_producto IN (?, ?) GROUP BY id_empresa, stock ORDER BY id_empresa', [d.p1, d.p3]);
    expect(filas.find((f) => f.id_empresa === d.e2).stock).toBe('40.00');
  });
});

describe('Vista v_stock_transito (mercancía en camino)', () => {
  it('muestra lo que salió en traslados EN_TRANSITO y deja de mostrarlo al recibir', async () => {
    const t = await insertar(c, "INSERT INTO traslados (id_empresa, id_bodega_origen, id_bodega_destino, fecha, id_usuario) VALUES (1, ?, ?, '2026-11-05', ?)", [d.b1, d.b1n, d.u1]);
    await movimiento(c, d, { tipo: 'TRASLADO_SALIDA', cantidad: 3, id_traslado: t, stock_resultante: 50 });
    const [filas] = await c.query('SELECT id_producto, id_bodega_origen, id_bodega_destino, cantidad FROM v_stock_transito WHERE id_empresa = 1');
    expect(filas).toEqual([{ id_producto: d.p1, id_bodega_origen: d.b1, id_bodega_destino: d.b1n, cantidad: '3.00' }]);
    // Mientras viaja no está en ninguna bodega: el total baja de 65.75 a 62.75
    expect((await c.query('SELECT stock FROM v_stock_producto WHERE id_producto = ?', [d.p1]))[0][0].stock).toBe('62.75');
    await movimiento(c, d, { tipo: 'TRASLADO_ENTRADA', cantidad: 3, id_bodega: d.b1n, id_traslado: t, stock_resultante: 15.75 });
    await c.query("UPDATE traslados SET estado = 'RECIBIDO', recibido_en = '2026-11-05 12:00:00', id_usuario_recibe = ? WHERE id_traslado = ?", [d.u1, t]);
    expect((await c.query('SELECT COUNT(*) AS n FROM v_stock_transito'))[0][0].n).toBe(0);
    expect((await c.query('SELECT stock FROM v_stock_producto WHERE id_producto = ?', [d.p1]))[0][0].stock).toBe('65.75');
  });
});

describe('Vista v_stock_producto (todas las bodegas)', () => {
  it('da el total del producto en todas las bodegas', async () => {
    const [[f]] = await c.query('SELECT stock FROM v_stock_producto WHERE id_producto = ?', [d.p1]);
    expect(f.stock).toBe('65.75');
  });
  it('incluye los productos sin movimientos con stock 0', async () => {
    const [[f]] = await c.query('SELECT codigo, stock FROM v_stock_producto WHERE id_producto = ?', [d.p2]);
    expect(f).toEqual({ codigo: 'A002', stock: '0.00' });
  });
  it('cada empresa ve solo sus productos', async () => {
    const [filas] = await c.query('SELECT codigo FROM v_stock_producto WHERE id_empresa = ? ORDER BY codigo', [d.e2]);
    expect(filas.map((f) => f.codigo)).toEqual(['A001']);
  });
  it('suma los movimientos en una sola pasada antes de unirlos con los productos (migración 011)', async () => {
    // Antes MySQL buscaba los movimientos de cada producto; con estadísticas viejas usaba un índice que solo filtra por
    // empresa y recorría todos los movimientos por cada producto (49,6 s con 1.000 productos). Ahora la tabla de
    // movimientos se lee una sola vez, dentro de la tabla derivada que suma por producto, sin importar las estadísticas.
    const [plan] = await c.query('EXPLAIN SELECT id_producto, stock FROM v_stock_producto WHERE id_empresa = 1');
    const movimientos = plan.filter((f) => f.table === 'm');
    expect(movimientos).toHaveLength(1);
    expect(movimientos[0].select_type).toBe('DERIVED');
    expect(plan.some((f) => String(f.table).startsWith('<derived'))).toBe(true);
  });
});
