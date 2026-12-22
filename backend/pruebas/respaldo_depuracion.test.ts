// El respaldo automático del servidor borra los respaldos viejos, pero siempre conserva un mínimo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { depurarRespaldos, listarRespaldos } from '../src/respaldo.js';

let carpeta = '';
beforeEach(() => { carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'qaso-depurar-')); });
afterEach(() => { fs.rmSync(carpeta, { recursive: true, force: true }); });

/** Crea un respaldo vacío con la fecha indicada en el nombre (y su .sha256). */
function respaldo(fecha: string, hora = '02-30-00'): string {
  const archivo = `respaldo_${fecha}_${hora}.json.gz`;
  fs.writeFileSync(path.join(carpeta, archivo), 'x');
  fs.writeFileSync(path.join(carpeta, archivo + '.sha256'), 'h  ' + archivo + '\n');
  return archivo;
}
const quedan = () => listarRespaldos(carpeta).map((r) => r.archivo.slice(9, 19));

describe('depurarRespaldos', () => {
  it('borra los de hace más de N días (con su .sha256) y conserva los demás', () => {
    for (const f of ['2026-10-25', '2026-10-30', '2026-10-31', '2026-11-01', '2026-11-15', '2026-11-29']) respaldo(f);
    // 30 días hasta el 29 de noviembre: del 31 de octubre en adelante
    const borrados = depurarRespaldos(carpeta, { hoy: '2026-11-29', dias: 30, minimo: 2 });
    expect(borrados).toEqual(['respaldo_2026-10-30_02-30-00.json.gz', 'respaldo_2026-10-25_02-30-00.json.gz']);
    expect(quedan()).toEqual(['2026-11-29', '2026-11-15', '2026-11-01', '2026-10-31']);
    expect(fs.readdirSync(carpeta).filter((a) => a.endsWith('.sha256'))).toHaveLength(4);
  });

  it('siempre conserva los más recientes, aunque sean viejos (si el respaldo automático dejó de funcionar)', () => {
    for (const f of ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01']) respaldo(f);
    expect(depurarRespaldos(carpeta, { hoy: '2026-11-29', dias: 30, minimo: 3 })).toEqual(['respaldo_2026-01-01_02-30-00.json.gz']);
    expect(quedan()).toEqual(['2026-04-01', '2026-03-01', '2026-02-01']);
  });

  it('cuenta los días por fecha del calendario, también al cambiar de mes y de año', () => {
    respaldo('2025-12-31', '23-59-59');
    respaldo('2026-01-01', '00-00-00');
    respaldo('2026-01-07');
    expect(depurarRespaldos(carpeta, { hoy: '2026-01-07', dias: 7, minimo: 1 })).toEqual(['respaldo_2025-12-31_23-59-59.json.gz']);
  });

  it('no toca otros archivos de la carpeta', () => {
    respaldo('2020-01-01');
    respaldo('2026-11-29');
    fs.writeFileSync(path.join(carpeta, 'notas.txt'), 'no es un respaldo');
    fs.writeFileSync(path.join(carpeta, 'respaldo_2020-01-01_02-30-00.json.gz.tmp'), 'a medio escribir');
    depurarRespaldos(carpeta, { hoy: '2026-11-29', dias: 30, minimo: 1 });
    expect(fs.readdirSync(carpeta).sort()).toEqual([
      'notas.txt', 'respaldo_2020-01-01_02-30-00.json.gz.tmp', 'respaldo_2026-11-29_02-30-00.json.gz', 'respaldo_2026-11-29_02-30-00.json.gz.sha256'
    ]);
  });

  it('con la carpeta vacía o inexistente no hace nada', () => {
    expect(depurarRespaldos(carpeta, { hoy: '2026-11-29', dias: 30, minimo: 7 })).toEqual([]);
    expect(depurarRespaldos(path.join(carpeta, 'no-existe'), { hoy: '2026-11-29', dias: 30, minimo: 7 })).toEqual([]);
  });

  it('rechaza días o mínimo inválidos (nunca borra todo por un error al escribir el comando)', () => {
    respaldo('2026-11-29');
    for (const op of [{ dias: 0, minimo: 7 }, { dias: 30, minimo: 0 }, { dias: Number.NaN, minimo: 7 }, { dias: 30, minimo: 1.5 }]) {
      expect(() => depurarRespaldos(carpeta, { hoy: '2026-11-29', ...op })).toThrow(/enteros mayores que 0/);
    }
    expect(quedan()).toEqual(['2026-11-29']);
  });
});
