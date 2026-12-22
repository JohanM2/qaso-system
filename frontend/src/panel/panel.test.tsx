// Indicadores del panel (variación, formatos, tarjetas) y gráficas con su tabla equivalente.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PanelDatos } from '../api/tipos';
import { GraficasPanel } from './Graficas';
import { etiquetaCubeta, fmtPesosCorto, formatear, gruposIndicadores, partesValor, variacion } from './indicadores';
import { Tarjeta } from './Tarjeta';

// jsdom no trae ResizeObserver, que usa el contenedor adaptable de Recharts
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

const base: PanelDatos = {
  ok: true, bodega: 'TODAS', verValores: false,
  periodo: { desde: '2026-11-20', hasta: '2026-11-29', dias: 10, anteriorDesde: '2026-11-10', anteriorHasta: '2026-11-19', agrupacion: 'dia' },
  indicadores: {
    entradas: { actual: 84, anterior: 100 }, salidas: { actual: 102, anterior: 40 }, porAgotarse: { actual: 1, anterior: 0 },
    sinSalidas: { actual: 1, anterior: 1 }, mermas: { actual: 5, anterior: 0 }, exactitud: { actual: 50, anterior: null },
    conteosAplicados: { actual: 1, anterior: 0 }, productosContados: { actual: 2, anterior: 0 }, ordenesTerminadas: { actual: 2, anterior: 0 },
    otif: { actual: 50, anterior: null }, lineasCompletas: { actual: 66.7, anterior: null }, diasEntrega: { actual: 2, anterior: null }
  },
  mermasPorMotivo: [{ motivo: 'Daño', unidades: 5 }, { motivo: 'Vencimiento', unidades: 0 }, { motivo: 'Pérdida o robo', unidades: 0 }],
  serie: [{ inicio: '2026-11-28', entradas: 10, salidas: 20 }, { inicio: '2026-11-29', entradas: 14, salidas: 0 }],
  topSalidas: [{ codigo: 'A001', nombre: 'Alfa', unidad: 'Unidades', activo: true, cantidad: 50, stock: 105, cobertura: 21 }],
  grupos: [{ grupo: 'G1', normales: 2, stockBajo: 1, sinStock: 0 }]
};
const conValores: PanelDatos = {
  ...base, verValores: true,
  serie: base.serie.map((b) => ({ ...b, valorEntradas: b.entradas * 5, valorSalidas: b.salidas * 15 })),
  topSalidas: base.topSalidas.map((p) => ({ ...p, valor: 750 })),
  valores: {
    inventario: { actual: 1754, anterior: 2470 }, productosSinCosto: 1, entradas: { actual: 312, anterior: 1500 }, costoSalidas: { actual: 942, anterior: 600 },
    rotacion: { actual: 0.45, anterior: 0.34 }, diasInventario: { actual: 22.4, anterior: 29.5 }, mermas: { actual: 75, anterior: 0 }, sinSalidas: { actual: 63, anterior: 70 }
  },
  abc: {
    productos: [
      { codigo: 'A001', nombre: 'Alfa', unidad: 'Unidades', cantidad: 50, valor: 750, porcentaje: 79.6, acumulado: 79.6, clase: 'A' },
      { codigo: 'B001', nombre: 'Beta', unidad: 'Unidades', cantidad: 48, valor: 192, porcentaje: 20.4, acumulado: 100, clase: 'A' }
    ],
    resumen: [{ clase: 'A', productos: 2, valor: 942, porcentaje: 100 }, { clase: 'B', productos: 0, valor: 0, porcentaje: 0 }, { clase: 'C', productos: 0, valor: 0, porcentaje: 0 }],
    sinCosto: 1
  },
  valorPorBodega: [{ codigo: 'NORTE', nombre: 'Bodega norte', valor: 75 }, { codigo: 'PRINCIPAL', nombre: 'Bodega principal', valor: 1679 }],
  valorPorGrupo: [{ grupo: 'G1', valor: 1579 }]
};

describe('Variación frente al período anterior', () => {
  it('en porcentaje del valor anterior, con flecha y calidad según lo que es mejor', () => {
    expect(variacion({ actual: 102, anterior: 40 }, 'unidades', 'neutral')).toMatchObject({ direccion: 'sube', texto: '▲ 155 %', calidad: 'neutral' });
    expect(variacion({ actual: 75, anterior: 100 }, 'pesos', 'baja')).toMatchObject({ direccion: 'baja', texto: '▼ 25 %', calidad: 'buena' });
    expect(variacion({ actual: 0.45, anterior: 0.34 }, 'veces', 'baja')).toMatchObject({ direccion: 'sube', texto: '▲ 32,4 %', calidad: 'mala' });
    // El formato de moneda separa «$» del número con un espacio que no se parte (\s lo incluye)
    expect(variacion({ actual: 75, anterior: 100 }, 'pesos', 'baja').lectura).toMatch(/^Bajó 25 % frente al período anterior \(\$\s100\)\.$/);
  });

  it('los porcentajes cambian en puntos, no en porcentaje', () => {
    expect(variacion({ actual: 95, anterior: 90 }, 'porcentaje', 'sube')).toMatchObject({ direccion: 'sube', texto: '▲ 5 puntos', calidad: 'buena' });
    expect(variacion({ actual: 76.2, anterior: 89.3 }, 'porcentaje', 'sube')).toMatchObject({ texto: '▼ 13,1 puntos', calidad: 'mala' });
    expect(variacion({ actual: 91, anterior: 90 }, 'porcentaje', 'sube').texto).toBe('▲ 1 punto');
  });

  it('sin base: anterior 0, sin cambio, o sin datos', () => {
    expect(variacion({ actual: 5, anterior: 0 }, 'unidades', 'baja')).toMatchObject({ direccion: 'sube', texto: '▲', calidad: 'mala' });
    expect(variacion({ actual: 5, anterior: 0 }, 'unidades', 'baja').lectura).toBe('Subió frente al período anterior, que tuvo 0.');
    expect(variacion({ actual: 0, anterior: 0 }, 'productos', 'baja')).toMatchObject({ direccion: 'igual', texto: '= sin cambio', calidad: 'neutral' });
    expect(variacion({ actual: 50, anterior: null }, 'porcentaje', 'sube')).toMatchObject({ direccion: null, texto: 'Sin dato anterior' });
    expect(variacion({ actual: null, anterior: 80 }, 'porcentaje', 'sube')).toMatchObject({ direccion: null, texto: 'Sin datos del período' });
  });
});

describe('Formatos', () => {
  it('pesos abreviados en millones y valores con su unidad', () => {
    expect(fmtPesosCorto(1754)).toMatch(/^\$\s?1\.754$/);
    expect(fmtPesosCorto(19_312_000)).toBe('$ 19,3 M');
    expect(fmtPesosCorto(1_250_000_000)).toBe('$ 1.250 M');
    expect(formatear(1, 'dias')).toBe('1 día');
    expect(formatear(26.5, 'dias')).toBe('26,5 días');
    expect(formatear(null, 'porcentaje')).toBe('—');
    expect(partesValor(3, 'productos')).toEqual({ numero: '3', unidad: 'productos' });
    expect(partesValor(76.2, 'porcentaje')).toEqual({ numero: '76,2', unidad: '%' });
    expect(partesValor(1, 'veces')).toEqual({ numero: '1', unidad: 'vez' });
  });

  it('etiquetas de las barras en el tiempo', () => {
    expect(etiquetaCubeta('2026-11-05', 'dia')).toBe('05/11');
    expect(etiquetaCubeta('2026-11-02', 'semana')).toBe('sem. 02/11');
    expect(etiquetaCubeta('2026-11-01', 'mes')).toBe('nov. 2026');
  });
});

describe('Indicadores por rol', () => {
  it('sin valores (BODEGA o CONSULTA) no aparece ningún indicador en pesos', () => {
    const ids = gruposIndicadores(base).flatMap((g) => g.indicadores.map((i) => i.id));
    expect(ids).toEqual(['por-agotarse', 'mercancia-quieta', 'exactitud', 'entradas', 'salidas', 'mermas', 'otif', 'lineas-completas', 'dias-entrega']);
    expect(gruposIndicadores(base)[1].indicadores.find((i) => i.id === 'mermas')!.formato).toBe('unidades');
  });

  it('con valores (ADMIN) se agregan valor del inventario, rotación y días de inventario, y las mermas van en pesos', () => {
    const grupos = gruposIndicadores(conValores);
    expect(grupos.map((g) => g.titulo)).toEqual(['Inventario', 'Movimiento', 'Proveedores']);
    expect(grupos[0].indicadores.map((i) => i.id)).toEqual(['valor-inventario', 'rotacion', 'dias-inventario', 'por-agotarse', 'mercancia-quieta', 'exactitud']);
    const mermas = grupos[1].indicadores.find((i) => i.id === 'mermas')!;
    expect(mermas.formato).toBe('pesos');
    expect(mermas.par(conValores)).toEqual({ actual: 75, anterior: 0 });
    expect(grupos[0].indicadores[0].detalle!(conValores)).toBe('1 producto con stock no tiene costo conocido (cuentan como $ 0).');
  });
});

describe('Tarjeta de un indicador', () => {
  it('muestra el valor, la variación con su lectura completa y, con «?», la fórmula', async () => {
    const def = gruposIndicadores(conValores)[0].indicadores.find((i) => i.id === 'rotacion')!;
    render(<ul><Tarjeta def={def} datos={conValores} /></ul>);
    const tarjeta = screen.getByRole('listitem');
    expect(within(tarjeta).getByRole('heading', { name: 'Rotación del inventario' })).toBeTruthy();
    expect(tarjeta.querySelector('.indicador-valor')!.textContent).toBe('0,45 veces');
    expect(tarjeta.querySelector('.indicador-variacion')!.className).toContain('variacion-buena');
    expect(tarjeta.textContent).toContain('Subió 32,4 % frente al período anterior (0,34 veces).');
    const boton = within(tarjeta).getByRole('button', { name: 'Cómo se calcula: Rotación del inventario' });
    const formula = document.getElementById('formula-rotacion')!;
    expect(formula.hidden).toBe(true);
    await userEvent.click(boton);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(formula.hidden).toBe(false);
    expect(formula.textContent).toContain('costo de las salidas ÷ valor promedio del inventario');
  });
});

describe('Gráficas del panel', () => {
  it('cada gráfica tiene su tabla equivalente', async () => {
    render(<GraficasPanel d={conValores} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent))
      .toEqual(['Entradas y salidas', 'Productos con más salidas', 'Estado actual por grupo', 'Clasificación ABC', 'Valor del inventario']);
    const abc = document.getElementById('grafica-abc')!;
    await userEvent.click(within(abc).getByRole('button', { name: 'Ver como tabla' }));
    const filas = within(abc).getAllByRole('row').slice(1).map((f) => f.textContent);
    expect(filas[0]).toContain('A');
    expect(filas[0]).toContain('Alfa');
    expect(filas[0]).toContain('79,6 %');
    expect(within(abc).getByText(/1 producto con salidas no se clasificó/)).toBeTruthy();
    const flujo = document.getElementById('grafica-flujo')!;
    expect(flujo.querySelector('figcaption')!.textContent).toBe('En el período entraron 24 y salieron 20 unidades.');
    await userEvent.click(within(flujo).getByRole('button', { name: 'Pesos' }));
    expect(flujo.querySelector('figcaption')!.textContent).toMatch(/entraron \$\s?120 y salieron \$\s?300\./);
  });

  it('sin valores no hay ABC, ni valor del inventario, ni el botón de pesos', () => {
    render(<GraficasPanel d={base} />);
    expect(screen.queryByText('Clasificación ABC')).toBeNull();
    expect(screen.queryByText('Valor del inventario')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pesos' })).toBeNull();
  });
});
