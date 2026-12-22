// Varias empresas en la misma aplicación (migración 008):
// rol PLATAFORMA sin empresa, usuarios que no cambian de empresa, datos e inactivación de la empresa,
// y números consecutivos por empresa de traslados y recepciones.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, datosBase, insertar, uno } from './ayuda.mjs';

let c, d;
beforeAll(async () => {
  c = await baseNueva();
  d = await datosBase(c);
});
afterAll(async () => { await c?.end(); });

describe('Rol PLATAFORMA', () => {
  it('un usuario PLATAFORMA no tiene empresa', async () => {
    await expect(insertar(c, "INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (NULL, 'operador', 'Operador', 4)")).resolves.toBeGreaterThan(0);
  });
  it('un usuario PLATAFORMA no puede pertenecer a una empresa', async () => {
    await expect(c.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (1, 'operador.dos', 'Operador', 4)")).rejects.toThrow(/ck_usr_plataforma/);
  });
  it('los demás roles siempre tienen empresa', async () => {
    for (const rol of [1, 2, 3]) {
      await expect(c.query("INSERT INTO usuarios (id_empresa, usuario, nombre, id_rol) VALUES (NULL, ?, 'Sin empresa', ?)", ['sin.empresa' + rol, rol])).rejects.toThrow(/ck_usr_plataforma/);
    }
  });
  it('no se puede convertir un usuario de empresa en PLATAFORMA ni al revés', async () => {
    await expect(c.query('UPDATE usuarios SET id_rol = 4 WHERE id_usuario = ?', [d.u1])).rejects.toThrow(/ck_usr_plataforma/);
    await expect(c.query("UPDATE usuarios SET id_rol = 1 WHERE usuario = 'operador'")).rejects.toThrow(/ck_usr_plataforma/);
    await expect(c.query("UPDATE usuarios SET id_rol = 1, id_empresa = 1 WHERE usuario = 'operador'")).rejects.toThrow(/otra empresa/);
  });
});

describe('Un usuario no cambia de empresa', () => {
  it('se rechaza pasar un usuario a otra empresa', async () => {
    await expect(c.query('UPDATE usuarios SET id_empresa = ? WHERE id_usuario = ?', [d.e2, d.u1])).rejects.toThrow(/otra empresa/);
  });
  it('los demás datos del usuario sí se pueden cambiar', async () => {
    await c.query("UPDATE usuarios SET nombre = 'Admin renombrado' WHERE id_usuario = ?", [d.u1]);
    expect((await uno(c, 'SELECT nombre FROM usuarios WHERE id_usuario = ?', [d.u1])).nombre).toBe('Admin renombrado');
  });
});

describe('Empresas', () => {
  it('guardan sus datos de contacto', async () => {
    await c.query("UPDATE empresas SET nit = '900123456-8', direccion = 'Calle 1', telefono = '601 555 0000', correo = 'contacto@empresa.test', actualizado_en = NOW() WHERE id_empresa = ?", [d.e2]);
    expect(await uno(c, 'SELECT nit, direccion, telefono, correo FROM empresas WHERE id_empresa = ?', [d.e2]))
      .toEqual({ nit: '900123456-8', direccion: 'Calle 1', telefono: '601 555 0000', correo: 'contacto@empresa.test' });
  });
  it('el nombre y el NIT no se repiten entre empresas', async () => {
    await expect(c.query("INSERT INTO empresas (nombre) VALUES ('Empresa dos')")).rejects.toThrow(/uq_emp_nombre/);
    await expect(c.query("INSERT INTO empresas (nombre, nit) VALUES ('Empresa tres', '900123456-8')")).rejects.toThrow(/uq_emp_nit/);
  });
  it('se inactivan con fecha y motivo (de al menos 5 caracteres)', async () => {
    await expect(c.query('UPDATE empresas SET activo = FALSE WHERE id_empresa = ?', [d.e2])).rejects.toThrow(/ck_emp_inactiva/);
    await expect(c.query("UPDATE empresas SET activo = FALSE, inactivada_en = NOW(), motivo_inactivacion = 'no' WHERE id_empresa = ?", [d.e2])).rejects.toThrow(/ck_emp_motivo/);
    await c.query("UPDATE empresas SET activo = FALSE, inactivada_en = NOW(), motivo_inactivacion = 'Terminó el contrato' WHERE id_empresa = ?", [d.e2]);
    await expect(c.query('UPDATE empresas SET activo = TRUE WHERE id_empresa = ?', [d.e2])).rejects.toThrow(/ck_emp_inactiva/);
    await c.query('UPDATE empresas SET activo = TRUE, inactivada_en = NULL, motivo_inactivacion = NULL WHERE id_empresa = ?', [d.e2]);
  });
  it('nunca se borran ni cambian de identificador', async () => {
    await expect(c.query('DELETE FROM empresas WHERE id_empresa = ?', [d.e2])).rejects.toThrow(/no se pueden borrar/);
    await expect(c.query('UPDATE empresas SET id_empresa = 99 WHERE id_empresa = ?', [d.e2])).rejects.toThrow(/no se pueden cambiar/);
  });
});

describe('Números consecutivos por empresa', () => {
  const traslado = (e, origen, destino, u, numero = 0) => insertar(c,
    "INSERT INTO traslados (id_empresa, numero, id_bodega_origen, id_bodega_destino, fecha, id_usuario) VALUES (?, ?, ?, ?, '2026-11-10', ?)",
    [e, numero, origen, destino, u]);

  it('cada empresa numera sus traslados desde 1', async () => {
    const b2n = await insertar(c, "INSERT INTO bodegas (id_empresa, codigo, nombre) VALUES (?, 'NORTE', 'Norte dos')", [d.e2]);
    const t1 = await traslado(d.e1, d.b1, d.b1n, d.u1);
    const t2 = await traslado(d.e1, d.b1n, d.b1, d.u1);
    const t3 = await traslado(d.e2, d.b2, b2n, d.u2);
    const numeros = async (id) => (await uno(c, 'SELECT numero FROM traslados WHERE id_traslado = ?', [id])).numero;
    expect([await numeros(t1), await numeros(t2), await numeros(t3)]).toEqual([1, 2, 1]);
  });
  it('un número no se repite en la empresa y no cambia', async () => {
    await expect(traslado(d.e1, d.b1, d.b1n, d.u1, 1)).rejects.toThrow(/uq_tra_numero/);
    await expect(c.query('UPDATE traslados SET numero = 50 WHERE id_empresa = 1 AND numero = 1')).rejects.toThrow(/no se pueden cambiar/);
  });
  it('cada empresa numera sus recepciones desde 1, y no cambian', async () => {
    const prv1 = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (1, 'Proveedor uno')");
    const prv2 = await insertar(c, "INSERT INTO proveedores (id_empresa, nombre) VALUES (?, 'Proveedor dos')", [d.e2]);
    const rec = (e, prv, b, u) => insertar(c, "INSERT INTO recepciones (id_empresa, id_proveedor, id_bodega, fecha, id_usuario) VALUES (?, ?, ?, '2026-11-10', ?)", [e, prv, b, u]);
    await rec(d.e1, prv1, d.b1, d.u1);
    await rec(d.e1, prv1, d.b1, d.u1);
    await rec(d.e2, prv2, d.b2, d.u2);
    const [filas] = await c.query('SELECT id_empresa AS e, numero FROM recepciones ORDER BY id_recepcion');
    expect(filas).toEqual([{ e: d.e1, numero: 1 }, { e: d.e1, numero: 2 }, { e: d.e2, numero: 1 }]);
    await expect(c.query('UPDATE recepciones SET numero = 9')).rejects.toThrow(/no se pueden modificar/);
  });
  it('las órdenes de compra también toman su número del contador de la empresa', async () => {
    const prv = (await uno(c, "SELECT id_proveedor AS id FROM proveedores WHERE nombre = 'Proveedor uno'")).id;
    const oc = () => insertar(c, "INSERT INTO ordenes_compra (id_empresa, numero, id_proveedor, id_bodega, fecha, id_usuario) VALUES (1, 0, ?, ?, '2026-11-10', ?)", [prv, d.b1, d.u1]);
    await oc();
    await oc();
    const [filas] = await c.query('SELECT numero FROM ordenes_compra WHERE id_empresa = 1 ORDER BY numero');
    expect(filas.map((f) => f.numero)).toEqual([1, 2]);
  });
  it('un número explícito (al restaurar un respaldo) hace avanzar el contador', async () => {
    const t = await traslado(d.e1, d.b1, d.b1n, d.u1, 40);
    expect((await uno(c, 'SELECT numero FROM traslados WHERE id_traslado = ?', [t])).numero).toBe(40);
    const t2 = await traslado(d.e1, d.b1, d.b1n, d.u1);
    expect((await uno(c, 'SELECT numero FROM traslados WHERE id_traslado = ?', [t2])).numero).toBe(41);
    // Un número menor que el último no hace retroceder el contador
    await traslado(d.e1, d.b1, d.b1n, d.u1, 10);
    expect((await uno(c, "SELECT ultimo FROM consecutivos WHERE id_empresa = 1 AND documento = 'TRASLADO'")).ultimo).toBe(41);
  });
  it('si una transacción se deshace, su número se vuelve a usar (sin huecos)', async () => {
    await c.beginTransaction();
    await traslado(d.e1, d.b1, d.b1n, d.u1);
    await c.rollback();
    const t = await traslado(d.e1, d.b1, d.b1n, d.u1);
    expect((await uno(c, 'SELECT numero FROM traslados WHERE id_traslado = ?', [t])).numero).toBe(42);
  });
  it('la aplicación no puede ejecutar el procedimiento del contador por su cuenta', async () => {
    const { conectarApp } = await import('./ayuda.mjs');
    const app = await conectarApp();
    try {
      await expect(app.query("CALL siguiente_numero(1, 'TRASLADO', @n)")).rejects.toThrow(/denied/);
    } finally {
      await app.end();
    }
  });
});
