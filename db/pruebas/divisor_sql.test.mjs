// El divisor de SQL debe partir los guiones igual que MySQL Workbench.
import { describe, it, expect } from 'vitest';
import { migrar } from './ayuda.mjs';

const { dividirSql, listarMigraciones } = migrar;

describe('Divisor de sentencias SQL', () => {
  it('separa por punto y coma e ignora líneas vacías y comentarios sueltos', () => {
    const r = dividirSql('SELECT 1;\n\n-- solo un comentario\nSELECT 2;\n/* otro */');
    expect(r).toHaveLength(2);
    expect(r[1]).toContain('SELECT 2');
  });

  it('no corta dentro de textos entre comillas ni de comentarios', () => {
    const r = dividirSql("INSERT INTO t VALUES ('a;b', \"c;d\", 'it''s', 'x\\'y'); -- fin; de verdad\nSELECT `col;umna` FROM t;");
    expect(r).toHaveLength(2);
    expect(r[0]).toContain("'a;b'");
    expect(r[0]).toContain("'x\\'y'");
    expect(r[1]).toContain('`col;umna`');
  });

  it('entiende DELIMITER para los disparadores con BEGIN ... END', () => {
    const sql = 'CREATE TABLE t (id INT);\nDELIMITER //\nCREATE TRIGGER x BEFORE INSERT ON t FOR EACH ROW\nBEGIN\n  SET @a = 1;\n  SET @b = 2;\nEND//\nDELIMITER ;\nSELECT 3;';
    const r = dividirSql(sql);
    expect(r).toHaveLength(3);
    expect(r[1]).toMatch(/^CREATE TRIGGER[\s\S]*SET @b = 2;\nEND$/);
    expect(r[2]).toBe('SELECT 3');
  });

  it('acepta finales de línea de Windows (CRLF)', () => {
    expect(dividirSql('SELECT 1;\r\nSELECT 2;\r\n')).toEqual(['SELECT 1', 'SELECT 2']);
  });

  it('avisa si una comilla queda sin cerrar', () => {
    expect(() => dividirSql("SELECT 'sin cerrar;")).toThrow(/sin cerrar/);
  });

  it('las migraciones del proyecto están numeradas sin huecos y se pueden dividir', () => {
    const lista = listarMigraciones(migrar.DIR_MIGRACIONES);
    expect(lista.map((m) => m.version)).toEqual(lista.map((_, i) => i + 1));
    for (const m of lista) expect(dividirSql(m.contenido).length).toBeGreaterThan(0);
  });
});
