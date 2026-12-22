import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, conectarApp, datosBase, insertar, movimiento } from './ayuda.mjs';

let c, d;
beforeAll(async () => {
  c = await baseNueva();
  d = await datosBase(c);
  d.prv = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor')");
});
afterAll(async () => { await c?.end(); });

/**
 * A crea una orden de compra y deja su transacción abierta; mientras tanto B registra un movimiento
 * (de otro producto) en la misma empresa. Devuelve lo que le pasó a B.
 */
async function movimientoMientrasSeNumera(numerar) {
  const a = await conectarApp(), b = await conectarApp();
  try {
    for (const cx of [a, b]) await cx.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await b.query('SET SESSION innodb_lock_wait_timeout = 2');
    await a.beginTransaction();
    let numero = 0;
    if (numerar === 'bloqueando la empresa') {
      await a.query('SELECT id_empresa FROM empresas WHERE id_empresa = 1 FOR UPDATE');
      numero = (await a.query('SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM ordenes_compra WHERE id_empresa = 1'))[0][0].n;
    }
    await a.query("INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, ?, ?, ?, '2026-11-10', ?)",
      [numero, d.prv, d.b1, d.u1]);
    const r = await movimiento(b, d, { id_producto: d.p2, cantidad: 1, stock_resultante: 1 }).then(() => 'registrado', (err) => err.code);
    await a.rollback();
    return r;
  } finally {
    await a.end();
    await b.end();
  }
}

describe('Numeración de documentos y movimientos simultáneos', () => {
  it('bloqueando la fila de la empresa, un movimiento de la misma empresa tiene que esperar a que termine la orden', async () => {
    expect(await movimientoMientrasSeNumera('bloqueando la empresa')).toBe('ER_LOCK_WAIT_TIMEOUT');
  });

  it('con la tabla consecutivos, el movimiento se registra sin esperar', async () => {
    expect(await movimientoMientrasSeNumera('con el contador')).toBe('registrado');
  });
});
