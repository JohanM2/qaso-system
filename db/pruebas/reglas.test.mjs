// Reglas de negocio y de integridad que hace cumplir la propia base de datos.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, datosBase, movimiento, insertar, uno } from './ayuda.mjs';

let c, d;
beforeAll(async () => { c = await baseNueva(); d = await datosBase(c); });
afterAll(async () => { await c?.end(); });

const traslado = (cambios = {}) => {
  const t = { id_empresa: d.e1, id_bodega_origen: d.b1, id_bodega_destino: d.b1n, fecha: '2026-11-02', id_usuario: d.u1, ...cambios };
  const k = Object.keys(t);
  return c.query('INSERT INTO traslados (' + k.join(', ') + ') VALUES (' + k.map(() => '?').join(', ') + ')', k.map((x) => t[x]));
};

describe('Auditoría de solo inserción', () => {
  it('permite registrar eventos', async () => {
    await c.query("INSERT INTO auditoria (id_empresa, usuario, rol, accion, objeto, detalle) VALUES (1, 'admin.prueba', 'ADMIN', 'Producto creado', 'A001', 'Producto A')");
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM auditoria')).n).toBe(1);
  });
  it('rechaza modificar un evento', async () => {
    await expect(c.query("UPDATE auditoria SET detalle = 'alterado'")).rejects.toThrow(/La auditoria no se puede modificar/);
  });
  it('rechaza borrar un evento', async () => {
    await expect(c.query('DELETE FROM auditoria')).rejects.toThrow(/La auditoria no se puede borrar/);
  });
});

describe('Movimientos', () => {
  it('acepta un ingreso válido', async () => {
    const [r] = await movimiento(c, d, { cantidad: 25.5, stock_resultante: 25.5 });
    expect(r.affectedRows).toBe(1);
  });
  it('no se pueden modificar ni borrar (los errores se corrigen con ajustes)', async () => {
    await expect(c.query('UPDATE movimientos SET cantidad = 1')).rejects.toThrow(/no se pueden modificar/);
    await expect(c.query('DELETE FROM movimientos')).rejects.toThrow(/no se pueden borrar/);
  });
  it('rechaza cantidades de 0, negativas o mayores a mil millones', async () => {
    await expect(movimiento(c, d, { cantidad: 0 })).rejects.toThrow(/ck_mov_cantidad/);
    await expect(movimiento(c, d, { cantidad: -5 })).rejects.toThrow(/ck_mov_cantidad/);
    await expect(movimiento(c, d, { cantidad: 1000000001 })).rejects.toThrow(/ck_mov_cantidad/);
  });
  it('exige motivo en los ajustes, pero no en ingresos y salidas', async () => {
    await expect(movimiento(c, d, { tipo: 'AJUSTE_NEGATIVO', cantidad: 1 })).rejects.toThrow(/ck_mov_motivo/);
    await expect(movimiento(c, d, { tipo: 'AJUSTE_POSITIVO', cantidad: 1, motivo: '   ' })).rejects.toThrow(/ck_mov_motivo/);
    await expect(movimiento(c, d, { tipo: 'AJUSTE_NEGATIVO', cantidad: 1, motivo: 'Daño' })).resolves.toBeTruthy();
    await expect(movimiento(c, d, { tipo: 'SALIDA', cantidad: 1 })).resolves.toBeTruthy();
  });
  it('rechaza fechas fuera de 2000-2100 e imposibles', async () => {
    await expect(movimiento(c, d, { fecha: '1999-12-31' })).rejects.toThrow(/ck_mov_fecha/);
    await expect(movimiento(c, d, { fecha: '2101-01-01' })).rejects.toThrow(/ck_mov_fecha/);
    await expect(movimiento(c, d, { fecha: '2026-02-31' })).rejects.toThrow(/Incorrect date value/);
  });
  it('rechaza un saldo resultante negativo', async () => {
    await expect(movimiento(c, d, { stock_resultante: -1 })).rejects.toThrow(/ck_mov_resultado/);
  });
  it('rechaza un tipo de movimiento desconocido', async () => {
    await expect(movimiento(c, d, { tipo: 'REGALO' })).rejects.toThrow(/Data truncated|tipo/);
  });
});

describe('Productos', () => {
  it('el código es único dentro de la empresa (sin importar mayúsculas)', async () => {
    await expect(insertar(c, 'INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo) VALUES (1, ?, ?, ?, ?)', ['a001', 'Repetido', d.uni1, d.grp1]))
      .rejects.toThrow(/Duplicate entry '1-a001' for key 'productos\.uq_prd_codigo'/);
  });
  it('el mismo código sí se puede usar en otra empresa', async () => {
    expect(d.p3).toBeGreaterThan(0);
  });
  it('el código de barras es único por empresa, y puede faltar en varios productos', async () => {
    await c.query("UPDATE productos SET codigo_barras = '2009000000011' WHERE id_producto = ?", [d.p1]);
    await expect(c.query("UPDATE productos SET codigo_barras = '2009000000011' WHERE id_producto = ?", [d.p2])).rejects.toThrow(/uq_prd_barras/);
    await c.query("UPDATE productos SET codigo_barras = '2009000000011' WHERE id_producto = ?", [d.p3]);
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM productos WHERE codigo_barras IS NULL')).n).toBe(1);
  });
  it('rechaza stock mínimo negativo y nombres de menos de 2 letras', async () => {
    await expect(c.query('UPDATE productos SET stock_minimo = -1 WHERE id_producto = ?', [d.p1])).rejects.toThrow(/ck_prd_minimo/);
    await expect(c.query("UPDATE productos SET nombre = ' x ' WHERE id_producto = ?", [d.p1])).rejects.toThrow(/ck_prd_nombre/);
  });
});

describe('Separación entre empresas', () => {
  it('un producto no puede usar la unidad ni el grupo de otra empresa', async () => {
    await expect(insertar(c, 'INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo) VALUES (1, ?, ?, ?, ?)', ['X1', 'Mezclado', d.uni2, d.grp1]))
      .rejects.toThrow(/fk_prd_unidad/);
    await expect(insertar(c, 'INSERT INTO productos (id_empresa, codigo, nombre, id_unidad, id_grupo) VALUES (1, ?, ?, ?, ?)', ['X2', 'Mezclado', d.uni1, d.grp2]))
      .rejects.toThrow(/fk_prd_grupo/);
  });
  it('un movimiento no puede mezclar producto, bodega o usuario de otra empresa', async () => {
    await expect(movimiento(c, d, { id_producto: d.p3 })).rejects.toThrow(/fk_mov_producto/);
    await expect(movimiento(c, d, { id_bodega: d.b2 })).rejects.toThrow(/fk_mov_bodega/);
    await expect(movimiento(c, d, { id_usuario: d.u2 })).rejects.toThrow(/fk_mov_usuario/);
  });
  it('una orden de compra no puede incluir productos de otra empresa', async () => {
    const prv = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor de prueba')");
    const oc = await insertar(c, "INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, 1, ?, ?, '2026-11-01', ?)", [prv, d.b1, d.u1]);
    await expect(c.query('INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 5, 100)', [oc, d.p3]))
      .rejects.toThrow(/fk_ocd_producto/);
    await expect(c.query('INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (?, ?, ?, 5, 100)', [d.e2, oc, d.p3]))
      .rejects.toThrow(/fk_ocd_orden/);
  });
});

describe('Traslados', () => {
  it('rechaza un traslado a la misma bodega', async () => {
    await expect(traslado({ id_bodega_destino: d.b1 })).rejects.toThrow(/ck_tra_bodegas/);
  });
  it('rechaza un traslado hacia una bodega de otra empresa', async () => {
    await expect(traslado({ id_bodega_destino: d.b2 })).rejects.toThrow(/fk_tra_destino/);
  });
  it('un traslado RECIBIDO debe tener fecha de recibido, y uno en tránsito no', async () => {
    await expect(traslado({ estado: 'RECIBIDO' })).rejects.toThrow(/ck_tra_recibido/);
    await expect(traslado({ recibido_en: '2026-11-03 10:00:00' })).rejects.toThrow(/ck_tra_recibido/);
  });
  it('los movimientos de traslado deben pertenecer a un traslado, y los demás no', async () => {
    await expect(movimiento(c, d, { tipo: 'TRASLADO_SALIDA', cantidad: 1 })).rejects.toThrow(/ck_mov_traslado/);
    const [t] = await traslado();
    await expect(movimiento(c, d, { tipo: 'INGRESO', id_traslado: t.insertId })).rejects.toThrow(/ck_mov_traslado/);
  });
  it('la salida debe ser de la bodega de origen y la entrada a la de destino', async () => {
    const [t] = await traslado();
    await expect(movimiento(c, d, { tipo: 'TRASLADO_SALIDA', cantidad: 1, id_bodega: d.b1n, id_traslado: t.insertId }))
      .rejects.toThrow(/no coincide con la del traslado/);
    await expect(movimiento(c, d, { tipo: 'TRASLADO_ENTRADA', cantidad: 1, id_bodega: d.b1, id_traslado: t.insertId }))
      .rejects.toThrow(/no coincide con la del traslado/);
    await expect(movimiento(c, d, { tipo: 'TRASLADO_SALIDA', cantidad: 1, id_bodega: d.b1, id_traslado: t.insertId })).resolves.toBeTruthy();
    await expect(movimiento(c, d, { tipo: 'TRASLADO_ENTRADA', cantidad: 1, id_bodega: d.b1n, id_traslado: t.insertId })).resolves.toBeTruthy();
  });
});

describe('Traslados: recepción y anulación (migración 006)', () => {
  const recibir = (id) => c.query("UPDATE traslados SET estado = 'RECIBIDO', recibido_en = '2026-11-04 09:00:00', id_usuario_recibe = ? WHERE id_traslado = ?", [d.u1, id]);
  const anular = (id, motivo = 'Se envió por error') =>
    c.query("UPDATE traslados SET estado = 'ANULADO', anulado_en = '2026-11-04 09:00:00', id_usuario_anula = ?, motivo_anulacion = ? WHERE id_traslado = ?", [d.u1, motivo, id]);

  it('anular exige fecha de anulación y un motivo de al menos 5 letras', async () => {
    const [t] = await traslado();
    await expect(c.query("UPDATE traslados SET estado = 'ANULADO', motivo_anulacion = 'Error de envío' WHERE id_traslado = ?", [t.insertId])).rejects.toThrow(/ck_tra_anulado/);
    await expect(anular(t.insertId, ' no ')).rejects.toThrow(/ck_tra_motivo/);
    await expect(anular(t.insertId)).resolves.toBeTruthy();
  });
  it('los datos del envío no se pueden cambiar', async () => {
    const [t] = await traslado();
    await expect(c.query('UPDATE traslados SET id_bodega_destino = ? WHERE id_traslado = ?', [d.b1, t.insertId])).rejects.toThrow(/no se pueden cambiar/);
    await expect(c.query("UPDATE traslados SET fecha = '2026-11-05' WHERE id_traslado = ?", [t.insertId])).rejects.toThrow(/no se pueden cambiar/);
  });
  it('un traslado recibido o anulado ya no cambia, y ningún traslado se borra', async () => {
    const [t1] = await traslado();
    await recibir(t1.insertId);
    await expect(anular(t1.insertId)).rejects.toThrow(/recibido o anulado no se puede modificar/);
    const [t2] = await traslado();
    await anular(t2.insertId);
    await expect(recibir(t2.insertId)).rejects.toThrow(/recibido o anulado no se puede modificar/);
    await expect(c.query('DELETE FROM traslados WHERE id_traslado = ?', [t2.insertId])).rejects.toThrow(/no se pueden borrar/);
  });
  it('la mercancía vuelve al origen solo si el traslado está anulado', async () => {
    const [t] = await traslado();
    await movimiento(c, d, { tipo: 'TRASLADO_SALIDA', cantidad: 1, id_traslado: t.insertId });
    await expect(movimiento(c, d, { tipo: 'TRASLADO_ENTRADA', cantidad: 1, id_bodega: d.b1, id_traslado: t.insertId })).rejects.toThrow(/no coincide/);
    await anular(t.insertId);
    await expect(movimiento(c, d, { tipo: 'TRASLADO_ENTRADA', cantidad: 1, id_bodega: d.b1, id_traslado: t.insertId })).resolves.toBeTruthy();
    // Una salida sigue siendo solo del origen
    await expect(movimiento(c, d, { tipo: 'TRASLADO_SALIDA', cantidad: 1, id_bodega: d.b1n, id_traslado: t.insertId })).rejects.toThrow(/no coincide/);
  });
});

describe('Bodegas asignadas a usuarios (migración 006)', () => {
  it('se asigna una bodega una sola vez a cada usuario', async () => {
    await c.query('INSERT INTO usuarios_bodegas (id_empresa, id_usuario, id_bodega) VALUES (1, ?, ?)', [d.u1, d.b1n]);
    await expect(c.query('INSERT INTO usuarios_bodegas (id_empresa, id_usuario, id_bodega) VALUES (1, ?, ?)', [d.u1, d.b1n])).rejects.toThrow(/Duplicate entry/);
  });
  it('no se puede asignar la bodega de otra empresa ni un usuario de otra empresa', async () => {
    await expect(c.query('INSERT INTO usuarios_bodegas (id_empresa, id_usuario, id_bodega) VALUES (1, ?, ?)', [d.u1, d.b2])).rejects.toThrow(/fk_ub_bodega/);
    await expect(c.query('INSERT INTO usuarios_bodegas (id_empresa, id_usuario, id_bodega) VALUES (1, ?, ?)', [d.u2, d.b1])).rejects.toThrow(/fk_ub_usuario/);
  });
});

describe('Compras', () => {
  it('una orden no repite producto, y su fecha esperada no es anterior a la de la orden', async () => {
    const prv = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Otro proveedor')");
    await expect(c.query("INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, fecha_esperada, id_usuario) VALUES (1, 50, ?, ?, '2026-11-10', '2026-11-01', ?)", [prv, d.b1, d.u1]))
      .rejects.toThrow(/ck_oc_esperada/);
    const oc = await insertar(c, "INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, 51, ?, ?, '2026-11-10', ?)", [prv, d.b1, d.u1]);
    await c.query('INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 5, 100)', [oc, d.p1]);
    await expect(c.query('INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 2, 100)', [oc, d.p1]))
      .rejects.toThrow(/uq_ocd_producto/);
    await expect(insertar(c, "INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, 51, ?, ?, '2026-11-10', ?)", [prv, d.b1, d.u1]))
      .rejects.toThrow(/uq_oc_numero/);
  });
  it('solo un INGRESO puede venir de una recepción de compra', async () => {
    const prv = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor tres')");
    const rec = await insertar(c, "INSERT INTO recepciones (id_empresa, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, ?, ?, '2026-11-11', ?)", [prv, d.b1, d.u1]);
    await c.query('INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 5, 1200)', [rec, d.p1]);
    await expect(movimiento(c, d, { tipo: 'SALIDA', cantidad: 1, id_recepcion: rec })).rejects.toThrow(/ck_mov_recepcion/);
    await expect(movimiento(c, d, { tipo: 'INGRESO', cantidad: 5, id_recepcion: rec, costo_unitario: 1200 })).resolves.toBeTruthy();
    await expect(movimiento(c, d, { tipo: 'INGRESO', cantidad: 5, id_recepcion: 999999 })).rejects.toThrow(/fk_mov_recepcion/);
  });
});

describe('Compras: estados, líneas y recepciones (migración 007)', () => {
  let prv, prv2, numero = 100;
  beforeAll(async () => {
    prv = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor 007')");
    prv2 = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor 007 bis')");
  });

  /** Orden en BORRADOR con una línea de 10 unidades de A001 a 100 pesos. */
  async function orden() {
    const id = await insertar(c, "INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, ?, ?, ?, '2026-11-10', ?)",
      [numero++, prv, d.b1, d.u1]);
    const linea = await insertar(c, 'INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 10, 100)', [id, d.p1]);
    return { id, linea };
  }
  const enviar = (id) => c.query("UPDATE ordenes_compra SET estado = 'ENVIADA', id_usuario_envia = ?, enviado_en = '2026-11-10 10:00:00' WHERE id_orden = ?", [d.u1, id]);
  const estado = (id, e, extra = '') => c.query(`UPDATE ordenes_compra SET estado = ?${extra} WHERE id_orden = ?`, [e, id]);
  const anular = (id, motivo = 'Pedido duplicado') =>
    c.query("UPDATE ordenes_compra SET estado = 'ANULADA', id_usuario_anula = ?, anulado_en = '2026-11-11 10:00:00', motivo_anulacion = ? WHERE id_orden = ?", [d.u1, motivo, id]);
  const cerrar = (id, motivo = 'El proveedor no tiene más') =>
    c.query("UPDATE ordenes_compra SET estado = 'CERRADA', id_usuario_cierra = ?, cerrado_en = '2026-11-12 10:00:00', motivo_cierre = ? WHERE id_orden = ?", [d.u1, motivo, id]);
  async function recepcion(idOrden, cambios = {}) {
    const r = { id_empresa: 1, id_orden: idOrden, id_proveedor: prv, id_bodega: d.b1, fecha: '2026-11-11', id_usuario: d.u1, ...cambios };
    const k = Object.keys(r);
    return insertar(c, 'INSERT INTO recepciones (' + k.join(', ') + ') VALUES (' + k.map(() => '?').join(', ') + ')', k.map((x) => r[x]));
  }
  const recibir = (rec, linea, cantidad, producto = d.p1) =>
    c.query('INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, id_detalle_orden, cantidad, costo_unitario) VALUES (1, ?, ?, ?, ?, 100)', [rec, producto, linea, cantidad]);

  it('una orden enviada registra quién la envió, y un borrador no', async () => {
    const o = await orden();
    await expect(estado(o.id, 'ENVIADA')).rejects.toThrow(/ck_oc_enviada/);
    await expect(c.query("UPDATE ordenes_compra SET enviado_en = '2026-11-10 10:00:00' WHERE id_orden = ?", [o.id])).rejects.toThrow(/ck_oc_enviada/);
    await expect(enviar(o.id)).resolves.toBeTruthy();
  });

  it('no se envía una orden sin productos', async () => {
    const id = await insertar(c, "INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, ?, ?, ?, '2026-11-10', ?)",
      [numero++, prv, d.b1, d.u1]);
    await expect(enviar(id)).rejects.toThrow(/sin productos no se puede enviar/);
  });

  it('solo avanza por los estados permitidos', async () => {
    const o = await orden();
    await expect(estado(o.id, 'RECIBIDA')).rejects.toThrow(/no está permitido/);
    await enviar(o.id);
    await expect(estado(o.id, 'BORRADOR')).rejects.toThrow(/no está permitido/);
    await expect(estado(o.id, 'BORRADOR', ', enviado_en = NULL, id_usuario_envia = NULL')).rejects.toThrow(/ya no se puede editar/);
    await expect(cerrar(o.id)).rejects.toThrow(/no está permitido/);
    await expect(estado(o.id, 'PARCIAL')).rejects.toThrow(/todavía no tiene recepciones/);
    await expect(estado(o.id, 'RECIBIDA')).rejects.toThrow(/cantidades pendientes/);
  });

  it('una orden enviada ya no se edita, y su número y autor nunca cambian', async () => {
    const o = await orden();
    await c.query("UPDATE ordenes_compra SET observaciones = 'Editada en borrador', fecha_esperada = '2026-11-20' WHERE id_orden = ?", [o.id]);
    await expect(c.query('UPDATE ordenes_compra SET numero = 999 WHERE id_orden = ?', [o.id])).rejects.toThrow(/no se pueden cambiar/);
    await enviar(o.id);
    await expect(c.query("UPDATE ordenes_compra SET observaciones = 'Otra' WHERE id_orden = ?", [o.id])).rejects.toThrow(/ya no se puede editar/);
    await expect(c.query('UPDATE ordenes_compra SET id_proveedor = ? WHERE id_orden = ?', [prv2, o.id])).rejects.toThrow(/ya no se puede editar/);
  });

  it('las líneas solo cambian en BORRADOR y no pasan a otra orden', async () => {
    const o = await orden();
    const otra = await orden();
    await c.query('UPDATE ordenes_compra_detalle SET cantidad = 12 WHERE id_detalle = ?', [o.linea]);
    await expect(c.query('UPDATE ordenes_compra_detalle SET id_orden = ? WHERE id_detalle = ?', [otra.id, o.linea])).rejects.toThrow(/a otra orden/);
    await enviar(o.id);
    await expect(c.query('UPDATE ordenes_compra_detalle SET cantidad = 5 WHERE id_detalle = ?', [o.linea])).rejects.toThrow(/enviada no se pueden cambiar/);
    await expect(c.query('DELETE FROM ordenes_compra_detalle WHERE id_detalle = ?', [o.linea])).rejects.toThrow(/enviada no se pueden quitar/);
    await expect(c.query('DELETE FROM ordenes_compra_detalle WHERE id_detalle = ?', [otra.linea])).resolves.toBeTruthy();
  });

  it('anular y cerrar exigen fecha y un motivo de al menos 5 letras; ninguna orden se borra', async () => {
    const o = await orden();
    await expect(estado(o.id, 'ANULADA', ", motivo_anulacion = 'Error de digitación'")).rejects.toThrow(/ck_oc_anulada/);
    await expect(anular(o.id, ' no ')).rejects.toThrow(/ck_oc_motivo_anulacion/);
    await expect(anular(o.id)).resolves.toBeTruthy();
    await expect(enviar(o.id)).rejects.toThrow(/recibida, cerrada o anulada no se puede modificar/);
    await expect(c.query('DELETE FROM ordenes_compra WHERE id_orden = ?', [o.id])).rejects.toThrow(/no se pueden borrar/);
    const o2 = await orden();
    await enviar(o2.id);
    const rec = await recepcion(o2.id);
    await recibir(rec, o2.linea, 4);
    await estado(o2.id, 'PARCIAL');
    await expect(cerrar(o2.id, 'no')).rejects.toThrow(/ck_oc_motivo_cierre/);
    await expect(cerrar(o2.id)).resolves.toBeTruthy();
  });

  it('una orden con recepciones no se anula', async () => {
    const o = await orden();
    await enviar(o.id);
    await recepcion(o.id);
    await expect(anular(o.id)).rejects.toThrow(/con recepciones no se puede anular/);
  });

  it('solo se recibe de órdenes enviadas, y con su proveedor y su bodega', async () => {
    const o = await orden();
    await expect(recepcion(o.id)).rejects.toThrow(/órdenes de compra enviadas/);
    await enviar(o.id);
    await expect(recepcion(o.id, { id_proveedor: prv2 })).rejects.toThrow(/deben ser los de la orden/);
    await expect(recepcion(o.id, { id_bodega: d.b1n })).rejects.toThrow(/deben ser los de la orden/);
    await expect(recepcion(o.id)).resolves.toBeGreaterThan(0);
  });

  it('nunca se recibe más de lo pedido, sumando todas las recepciones', async () => {
    const o = await orden();
    await enviar(o.id);
    const r1 = await recepcion(o.id);
    await recibir(r1, o.linea, 6);
    const r2 = await recepcion(o.id);
    await expect(recibir(r2, o.linea, 4.01)).rejects.toThrow(/más de lo pedido/);
    await expect(recibir(r2, o.linea, 4)).resolves.toBeTruthy();
    await expect(estado(o.id, 'RECIBIDA')).resolves.toBeTruthy();
  });

  it('cada producto recibido corresponde a una línea de su orden y del mismo producto', async () => {
    const o = await orden();
    const otra = await orden();
    await enviar(o.id);
    const rec = await recepcion(o.id);
    await expect(c.query('INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 1, 100)', [rec, d.p1]))
      .rejects.toThrow(/debe corresponder a una línea/);
    await expect(recibir(rec, otra.linea, 1)).rejects.toThrow(/no es de esa orden/);
    await expect(recibir(rec, o.linea, 1, d.p2)).rejects.toThrow(/no es de esa orden/);
    const directa = await recepcion(null);
    await expect(recibir(directa, o.linea, 1)).rejects.toThrow(/compra directa no tiene líneas/);
  });

  it('las recepciones no se modifican ni se borran', async () => {
    const rec = await recepcion(null);
    await c.query('INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 3, 50)', [rec, d.p2]);
    await expect(c.query("UPDATE recepciones SET documento_proveedor = 'X' WHERE id_recepcion = ?", [rec])).rejects.toThrow(/no se pueden modificar/);
    await expect(c.query('DELETE FROM recepciones WHERE id_recepcion = ?', [rec])).rejects.toThrow(/no se pueden borrar/);
    await expect(c.query('UPDATE recepciones_detalle SET cantidad = 1 WHERE id_recepcion = ?', [rec])).rejects.toThrow(/no se pueden modificar/);
    await expect(c.query('DELETE FROM recepciones_detalle WHERE id_recepcion = ?', [rec])).rejects.toThrow(/no se pueden borrar/);
  });

  it('el ingreso de una recepción va a su bodega, con su cantidad y su costo, una sola vez', async () => {
    const rec = await recepcion(null);
    await c.query('INSERT INTO recepciones_detalle (id_empresa, id_recepcion, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 8, 250)', [rec, d.p2]);
    const base = { tipo: 'INGRESO', id_producto: d.p2, cantidad: 8, costo_unitario: 250, stock_resultante: 8, id_recepcion: rec };
    await expect(movimiento(c, d, { ...base, id_bodega: d.b1n })).rejects.toThrow(/no coincide con la de la recepción/);
    await expect(movimiento(c, d, { ...base, cantidad: 7 })).rejects.toThrow(/la cantidad y el costo de la recepción/);
    await expect(movimiento(c, d, { ...base, costo_unitario: null })).rejects.toThrow(/la cantidad y el costo de la recepción/);
    await expect(movimiento(c, d, { ...base, id_producto: d.p1 })).rejects.toThrow(/la cantidad y el costo de la recepción/);
    await expect(movimiento(c, d, base)).resolves.toBeTruthy();
    await expect(movimiento(c, d, base)).rejects.toThrow(/ya tiene su ingreso/);
  });

  it('la vista v_compras_pendientes muestra lo que falta de las órdenes abiertas', async () => {
    const o = await orden();
    await c.query('INSERT INTO ordenes_compra_detalle (id_empresa, id_orden, id_producto, cantidad, costo_unitario) VALUES (1, ?, ?, 3, 90)', [o.id, d.p2]);
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM v_compras_pendientes WHERE id_orden = ?', [o.id])).n).toBe(0);
    await enviar(o.id);
    const rec = await recepcion(o.id);
    await recibir(rec, o.linea, 10);
    await estado(o.id, 'PARCIAL');
    const [filas] = await c.query('SELECT id_producto, pedida, recibida, pendiente FROM v_compras_pendientes WHERE id_orden = ?', [o.id]);
    expect(filas).toEqual([{ id_producto: d.p2, pedida: '3.00', recibida: '0.00', pendiente: '3.00' }]);
    await cerrar(o.id);
    expect((await uno(c, 'SELECT COUNT(*) AS n FROM v_compras_pendientes WHERE id_orden = ?', [o.id])).n).toBe(0);
  });
});

describe('Usuarios y sesiones', () => {
  it('el nombre de usuario sigue las reglas (3 a 30, minúsculas, números, punto y guion)', async () => {
    for (const malo of ['ab', 'Admin', 'con espacio', 'ñandú', 'a'.repeat(31)]) {
      await expect(c.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (1, ?, 'Prueba', 3)", [malo]), malo).rejects.toThrow(/ck_usr_usuario|Data too long/);
    }
    await expect(c.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (1, 'ana.perez-2', 'Ana', 3)")).resolves.toBeTruthy();
  });
  it('el nombre de usuario es único en todo el sistema', async () => {
    await expect(c.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (?, 'admin.prueba', 'Otro', 3)", [d.e2])).rejects.toThrow(/uq_usr_usuario/);
  });
  it('no se puede activar la verificación en dos pasos sin secreto', async () => {
    await expect(c.query('UPDATE usuarios SET totp_activo = TRUE WHERE id_usuario = ?', [d.u1])).rejects.toThrow(/ck_usr_totp/);
  });
  it('una sesión debe expirar después de crearse y su token es único', async () => {
    const token = Buffer.alloc(32, 7);
    await expect(c.query("INSERT INTO sesiones (hash_token, id_usuario, creada_en, expira_en) VALUES (?, ?, '2026-11-01 10:00:00', '2026-11-01 09:00:00')", [token, d.u1]))
      .rejects.toThrow(/ck_ses_expira/);
    await c.query("INSERT INTO sesiones (hash_token, id_usuario, creada_en, expira_en) VALUES (?, ?, '2026-11-01 10:00:00', '2026-11-01 18:00:00')", [token, d.u1]);
    await expect(c.query("INSERT INTO sesiones (hash_token, id_usuario, creada_en, expira_en) VALUES (?, ?, '2026-11-01 10:00:00', '2026-11-01 18:00:00')", [token, d.u1]))
      .rejects.toThrow(/uq_ses_token/);
  });
});
