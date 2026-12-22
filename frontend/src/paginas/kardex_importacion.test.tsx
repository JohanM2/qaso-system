// Tabla del kardex (con y sin pesos) y revisión del archivo antes de subirlo.
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { FilaKardex, Kardex } from '../api/tipos';
import { MAX_BYTES, problemaArchivo } from './ImportarProductos';
import { TablaKardex, inicioDeMes, notaFila } from './Kardex';

const fila = (x: Partial<FilaKardex>): FilaKardex => ({
  fecha: '2026-11-20', tipo: 'INGRESO', documento: '', detalle: '', bodega: 'PRINCIPAL', entrada: 10, salida: null, saldo: 10,
  costoUnitario: 20, valor: 200, costoPropio: true, saldoValorado: false, costoPromedio: 20, valorSaldo: 200, ...x
});

const conPesos: Kardex = {
  ok: true, producto: { codigo: 'K001', nombre: 'Producto', unidad: 'Unidades', grupo: 'G', activo: true },
  periodo: { desde: '2026-11-01', hasta: '2026-11-30' }, verValores: true, metodo: 'Promedio ponderado permanente', enCamino: null,
  inicial: { cantidad: 6, costoPromedio: 10, valor: 60 },
  filas: [
    fila({ documento: 'R-000002', detalle: 'Compra a Proveedor', saldo: 16, costoPromedio: 16.25, valorSaldo: 260 }),
    fila({ tipo: 'SALIDA', entrada: null, salida: 3, costoUnitario: 16.25, valor: 48.75, costoPropio: false, saldo: 13, costoPromedio: 16.25, valorSaldo: 211.25 })
  ],
  totales: { entradas: 10, salidas: 3, valorEntradas: 200, valorSalidas: 48.75 },
  final: { cantidad: 13, costoPromedio: 16.25, valor: 211.25 }
};

describe('Tabla del kardex', () => {
  it('con pesos: entradas, salidas y saldo agrupados, con costo y valor en cada uno', () => {
    render(<TablaKardex k={conPesos} />);
    const tabla = screen.getByRole('table');
    for (const g of ['Entradas', 'Salidas', 'Saldo']) expect(within(tabla).getByRole('columnheader', { name: g })).toBeTruthy();
    expect(within(tabla).getAllByRole('columnheader', { name: 'Costo unitario' })).toHaveLength(2);
    expect(within(tabla).getByRole('rowheader', { name: 'Saldo inicial' })).toBeTruthy();
    const filas = within(tabla).getAllByRole('row');
    // 2 filas de títulos + saldo inicial + 2 movimientos + totales
    expect(filas).toHaveLength(6);
    expect(filas[3].textContent).toContain('R-000002');
    expect(filas[3].textContent).toContain('Compra a Proveedor');
    expect(filas[4].textContent?.replace(/\s/g, ' ')).toMatch(/\$ ?48,75/);
    expect(filas[5].textContent?.replace(/\s/g, ' ')).toMatch(/Totales del período.*\$ ?211,25/);
  });

  it('sin pesos (BODEGA y CONSULTA): solo cantidades', () => {
    const k: Kardex = {
      ...conPesos, verValores: false, inicial: { cantidad: 6 }, final: { cantidad: 13 }, totales: { entradas: 10, salidas: 3 },
      filas: conPesos.filas.map(({ fecha, tipo, documento, detalle, bodega, entrada, salida, saldo }) => ({ fecha, tipo, documento, detalle, bodega, entrada, salida, saldo }))
    };
    render(<TablaKardex k={k} />);
    const tabla = screen.getByRole('table');
    expect(tabla.textContent).not.toMatch(/Costo|Valor|\$/);
    expect(within(tabla).getByRole('columnheader', { name: 'Saldo (Unidades)' })).toBeTruthy();
    expect(within(tabla).getAllByRole('row')).toHaveLength(5);
  });

  it('la nota de cada fila explica de dónde salió su costo', () => {
    expect(notaFila(fila({}))).toBe('');
    expect(notaFila(fila({ costoPropio: false }))).toBe('Entró al costo promedio');
    expect(notaFila(fila({ saldoValorado: true }))).toBe('Lo que había sin costo tomó este costo');
    expect(notaFila(fila({ valor: null, costoUnitario: null }))).toBe('Sin costo todavía');
    expect(notaFila(fila({ tipo: 'SALIDA', entrada: null, salida: 1, costoPropio: false }))).toBe('');
    expect(inicioDeMes('2026-12-02')).toBe('2026-12-01');
  });
});

describe('Archivo de la importación (antes de subirlo)', () => {
  it('acepta Excel (.xlsx) y el delimitado por comas; rechaza el Excel antiguo, otros tipos, vacíos y grandes', () => {
    expect(problemaArchivo({ name: 'Productos.XLSX', size: 2000 })).toBeNull();
    expect(problemaArchivo({ name: 'productos.csv', size: 2000 })).toBeNull();
    expect(problemaArchivo({ name: 'productos.xls', size: 2000 })).toMatch(/versión antigua de Excel/);
    expect(problemaArchivo({ name: 'foto.png', size: 2000 })).toMatch(/Elija un archivo de Excel/);
    expect(problemaArchivo({ name: 'vacio.xlsx', size: 0 })).toMatch(/vacío/);
    expect(problemaArchivo({ name: 'grande.xlsx', size: MAX_BYTES + 1 })).toMatch(/más de 1 MB/);
  });
});
