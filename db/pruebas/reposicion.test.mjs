// Pronóstico de demanda y pedido sugerido (migración 010).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, datosBase, insertar, uno, BD } from './ayuda.mjs';

let c, d;
beforeAll(async () => {
  c = await baseNueva();
  d = await datosBase(c);
});
afterAll(async () => { await c?.end(); });

describe('Parámetros de reposición de la empresa', () => {
  it('cada empresa empieza con 95 % de nivel de servicio y revisión cada 7 días', async () => {
    expect(await uno(c, 'SELECT nivel_servicio, dias_revision FROM empresas WHERE id_empresa = ?', [d.e2])).toEqual({ nivel_servicio: '95.0', dias_revision: 7 });
  });
  it('el nivel de servicio va de 50 % a 99,9 %', async () => {
    for (const v of [50, 99.9, 97.5]) await expect(c.query('UPDATE empresas SET nivel_servicio = ? WHERE id_empresa = 1', [v])).resolves.toBeDefined();
    for (const v of [49.9, 100]) await expect(c.query('UPDATE empresas SET nivel_servicio = ? WHERE id_empresa = 1', [v]), String(v)).rejects.toThrow(/ck_emp_nivel_servicio/);
  });
  it('la revisión va de 1 a 90 días', async () => {
    await expect(c.query('UPDATE empresas SET dias_revision = 90 WHERE id_empresa = 1')).resolves.toBeDefined();
    for (const v of [0, 91]) await expect(c.query('UPDATE empresas SET dias_revision = ? WHERE id_empresa = 1', [v])).rejects.toThrow(/ck_emp_dias_revision/);
  });
});

describe('Días de entrega acordados con el proveedor', () => {
  it('son opcionales y van de 0 a 365', async () => {
    const p = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor con entrega')");
    expect((await uno(c, 'SELECT dias_entrega FROM proveedores WHERE id_proveedor = ?', [p])).dias_entrega).toBeNull();
    for (const v of [0, 365]) await expect(c.query('UPDATE proveedores SET dias_entrega = ? WHERE id_proveedor = ?', [v, p])).resolves.toBeDefined();
    await expect(c.query('UPDATE proveedores SET dias_entrega = 366 WHERE id_proveedor = ?', [p])).rejects.toThrow(/ck_prv_dias_entrega/);
  });
});

describe('Origen de la orden de compra', () => {
  let prv, oc;
  it('una orden nueva es MANUAL salvo que se diga que viene del pedido sugerido', async () => {
    prv = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor de órdenes')");
    const crear = (origen) => insertar(c,
      'INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, estado, id_usuario, creado_en' + (origen ? ', origen' : '') + ") VALUES (1, 0, ?, ?, '2026-11-20', 'BORRADOR', ?, NOW()" + (origen ? ', ?' : '') + ')',
      origen ? [prv, d.b1, d.u1, origen] : [prv, d.b1, d.u1]);
    const manual = await crear();
    oc = await crear('PEDIDO_SUGERIDO');
    const [filas] = await c.query('SELECT origen FROM ordenes_compra WHERE id_orden IN (?, ?) ORDER BY id_orden', [manual, oc]);
    expect(filas.map((f) => f.origen)).toEqual(['MANUAL', 'PEDIDO_SUGERIDO']);
    await expect(crear('OTRO')).rejects.toThrow(/origen/);
  });
  it('el origen no se puede cambiar, pero el resto del borrador sí', async () => {
    await expect(c.query("UPDATE ordenes_compra SET origen = 'MANUAL' WHERE id_orden = ?", [oc])).rejects.toThrow(/origen de una orden/);
    await expect(c.query("UPDATE ordenes_compra SET observaciones = 'Revisada' WHERE id_orden = ?", [oc])).resolves.toBeDefined();
  });
  it('el disparador del origen corre después de la validación de estados', async () => {
    const [filas] = await c.query(
      "SELECT trigger_name AS t FROM information_schema.triggers WHERE trigger_schema = ? AND event_object_table = 'ordenes_compra' AND action_timing = 'BEFORE' AND event_manipulation = 'UPDATE' ORDER BY action_order", [BD]);
    expect(filas.map((f) => f.t)).toEqual(['oc_valida_cambio', 'oc_origen_fijo']);
  });
});

describe('Índice de salidas por semana', () => {
  it('la suma de salidas por producto usa el índice nuevo', async () => {
    const [plan] = await c.query(
      "EXPLAIN SELECT id_producto, SUM(cantidad) FROM movimientos WHERE id_empresa = 1 AND tipo = 'SALIDA' AND fecha >= '2026-01-01' GROUP BY id_producto");
    expect(plan[0].possible_keys).toContain('ix_mov_tipo_fecha');
  });
});
