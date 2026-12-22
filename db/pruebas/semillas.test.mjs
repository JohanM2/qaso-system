// Los datos de prueba se cargan completos y son coherentes con las reglas del inventario.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, migrar, uno } from './ayuda.mjs';

let c;
beforeAll(async () => { c = await baseNueva({ semillas: true }); });
afterAll(async () => { await c?.end(); });

describe('Datos de prueba', () => {
  it('cargan 30 productos, 2 bodegas y 3 proveedores en la empresa principal', async () => {
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM productos WHERE id_empresa = 1')).n).toBe(30);
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM bodegas WHERE id_empresa = 1')).n).toBe(2);
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM proveedores WHERE id_empresa = 1')).n).toBe(3);
  });

  it('cargan una segunda empresa con sus propios datos, numerados desde 1', async () => {
    const e2 = await uno(c, "SELECT id_empresa AS id, nit FROM empresas WHERE nombre = 'Papelería La Demostración (prueba)'");
    expect(e2.nit).toBe('901000002-3');
    const contar = async (t) => (await uno(c, `SELECT COUNT(*) AS n FROM ${t} WHERE id_empresa = ?`, [e2.id])).n;
    expect([await contar('productos'), await contar('bodegas'), await contar('proveedores'), await contar('unidades'), await contar('grupos')]).toEqual([8, 1, 1, 14, 11]);
    expect(await contar('movimientos')).toBeGreaterThan(50);
    expect((await uno(c, 'SELECT numero, estado FROM ordenes_compra WHERE id_empresa = ?', [e2.id]))).toEqual({ numero: 1, estado: 'ENVIADA' });
    // Los códigos se pueden repetir entre empresas, pero cada movimiento es de un producto de su misma empresa
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM movimientos m JOIN productos p ON p.id_producto = m.id_producto WHERE p.id_empresa <> m.id_empresa')).n).toBe(0);
  });

  it('tienen movimientos de todos los tipos', async () => {
    const [filas] = await c.query('SELECT tipo, COUNT(*) AS n FROM movimientos GROUP BY tipo');
    expect(filas.map((f) => f.tipo).sort()).toEqual(['AJUSTE_NEGATIVO', 'AJUSTE_POSITIVO', 'INGRESO', 'SALIDA', 'TRASLADO_ENTRADA', 'TRASLADO_SALIDA']);
    expect(filas.reduce((s, f) => s + f.n, 0)).toBeGreaterThan(1000);
  });

  it('ningún producto queda con stock negativo en ninguna bodega', async () => {
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM v_stock WHERE stock < 0')).n).toBe(0);
  });

  it('el saldo resultante del último movimiento coincide con el stock calculado', async () => {
    const r = await uno(c,
      'SELECT COUNT(*) AS n FROM v_stock s WHERE s.stock <> (SELECT m.stock_resultante FROM movimientos m ' +
      'WHERE m.id_empresa = s.id_empresa AND m.id_producto = s.id_producto AND m.id_bodega = s.id_bodega ' +
      'ORDER BY m.fecha DESC, m.id_movimiento DESC LIMIT 1)');
    expect(r.n).toBe(0);
  });

  it('cada recepción tiene su ingreso y su orden queda RECIBIDA', async () => {
    const r = await uno(c,
      "SELECT (SELECT COUNT(*) FROM recepciones) AS rec, (SELECT COUNT(*) FROM movimientos WHERE id_recepcion IS NOT NULL) AS mov, " +
      "(SELECT COUNT(*) FROM ordenes_compra WHERE estado = 'RECIBIDA') AS recibidas");
    expect(r.rec).toBeGreaterThan(10);
    expect(r.mov).toBe(r.rec);
    expect(r.recibidas).toBe(r.rec);
  });

  it('las cantidades recibidas coinciden con los ingresos de compra', async () => {
    const r = await uno(c,
      'SELECT COUNT(*) AS n FROM recepciones_detalle rd JOIN movimientos m ON m.id_recepcion = rd.id_recepcion AND m.id_producto = rd.id_producto ' +
      'WHERE m.cantidad <> rd.cantidad OR m.costo_unitario <> rd.costo_unitario');
    expect(r.n).toBe(0);
  });

  it('el último traslado sigue en tránsito y los demás están recibidos', async () => {
    const [filas] = await c.query('SELECT estado, COUNT(*) AS n FROM traslados GROUP BY estado ORDER BY estado');
    expect(filas).toEqual([{ estado: 'EN_TRANSITO', n: 1 }, { estado: 'RECIBIDO', n: 4 }]);
  });

  it('los ajustes usan solo los motivos', async () => {
    const [filas] = await c.query("SELECT DISTINCT motivo FROM movimientos WHERE tipo LIKE 'AJUSTE%'");
    const permitidos = ['Conteo físico', 'Daño', 'Vencimiento', 'Pérdida o robo', 'Devolución', 'Corrección de registro', 'Otro'];
    filas.forEach((f) => expect(permitidos).toContain(f.motivo));
  });

  it('el usuario de los datos de prueba no puede iniciar sesión', async () => {
    const u = await uno(c, "SELECT activo, hash_clave FROM usuarios WHERE usuario = 'datos.prueba'");
    expect(u).toEqual({ activo: 0, hash_clave: null });
  });

  it('no se pueden cargar dos veces', async () => {
    await expect(migrar.cargarSemillas(c)).rejects.toThrow(/ya tiene productos/);
  });
});
