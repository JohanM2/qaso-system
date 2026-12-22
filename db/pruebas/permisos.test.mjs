// El usuario de la aplicación (qaso_app) solo puede trabajar con datos, nunca cambiar la estructura.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { baseNueva, conectarApp, datosBase, movimiento, uno, entorno } from './ayuda.mjs';

let c, app, d;
beforeAll(async () => {
  c = await baseNueva();
  d = await datosBase(c);
  app = await conectarApp();
});
afterAll(async () => { await app?.end(); await c?.end(); });

describe('Permisos de qaso_app', () => {
  it('puede leer y registrar datos', async () => {
    expect((await uno(app, 'SELECT COUNT(*) AS n FROM roles')).n).toBe(4);
    await expect(movimiento(app, d, { cantidad: 3, stock_resultante: 3 })).resolves.toBeTruthy();
    await expect(app.query("INSERT INTO auditoria (accion, usuario) VALUES ('Inicio de sesión', 'admin.prueba')")).resolves.toBeTruthy();
  });
  it('no puede crear, cambiar ni borrar tablas', async () => {
    await expect(app.query('CREATE TABLE intruso (id INT)')).rejects.toThrow(/CREATE command denied/);
    await expect(app.query('ALTER TABLE productos ADD COLUMN x INT')).rejects.toThrow(/ALTER command denied/);
    await expect(app.query('DROP TABLE movimientos')).rejects.toThrow(/DROP command denied/);
    await expect(app.query('TRUNCATE TABLE auditoria')).rejects.toThrow(/DROP command denied/);
  });
  it('no puede quitar los disparadores que protegen la auditoría', async () => {
    await expect(app.query('DROP TRIGGER aud_sin_delete')).rejects.toThrow(/denied/);
  });
  it('tampoco puede saltarse la auditoría de solo inserción', async () => {
    await expect(app.query('DELETE FROM auditoria')).rejects.toThrow(/no se puede borrar/);
  });
  it('no tiene acceso a otras bases del servidor', async () => {
    await expect(app.query('SELECT * FROM mysql.user')).rejects.toThrow(/denied/);
  });
  it('el usuario de la aplicación es distinto del migrador', () => {
    expect(entorno.app.usuario).not.toBe(entorno.migrador.usuario);
  });
});
