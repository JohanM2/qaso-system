// Motor de pronóstico, métricas, estadística, pedido sugerido y simulación (sin base de datos).
// Los valores esperados se calcularon a mano (ver los comentarios) o con Python (statistics.NormalDist y math.erfc).
import { describe, expect, it } from 'vitest';
import { clasificar } from '../src/prediccion/clasificacion.js';
import { erfc, normalAcumulada, normalInversa, wilcoxon } from '../src/prediccion/estadistica.js';
import { escalaMase, mae, mape, mase, sesgo, wape } from '../src/prediccion/metricas.js';
import { ajustar, correr, errorCuadraticoMedio, estadoInicial, REJILLAS } from '../src/prediccion/modelos.js';
import { MAXIMO_SEMANAS, pronosticar } from '../src/prediccion/pronostico.js';
import { calcularReposicion, demandaEnSemanas, horizonteNecesario } from '../src/prediccion/reposicion.js';
import { simularInventario } from '../src/prediccion/simulacion.js';

describe('Arranque de los modelos', () => {
  it('nivel, tendencia, tamaño, intervalo y probabilidad', () => {
    // nivel = (1+2+3+4)/4 = 2,5; tendencia = ((5+6+7+8)/4 − 2,5)/4 = 1; 8 semanas con venta de 9
    expect(estadoInicial([1, 2, 3, 4, 5, 6, 7, 8, 0])).toEqual({ nivel: 2.5, tendencia: 1, tamano: 4.5, intervalo: 1.125, probabilidad: 8 / 9 });
    // Menos de 8 semanas: sin tendencia; sin ventas: tamaño 0 e intervalo = semanas
    expect(estadoInicial([0, 0, 0])).toEqual({ nivel: 0, tendencia: 0, tamano: 0, intervalo: 3, probabilidad: 0 });
    expect(estadoInicial([])).toEqual({ nivel: 0, tendencia: 0, tamano: 0, intervalo: 1, probabilidad: 0 });
  });
});

describe('Modelos (valores calculados a mano)', () => {
  it('promedio móvil de 3 semanas', () => {
    const c = correr('PROMEDIO_MOVIL', [2, 4, 6, 8], { ventana: 3 }, estadoInicial([2, 4, 6, 8]));
    expect(c.pronostico(0, 1)).toBe(2);       // solo hay una semana
    expect(c.pronostico(1, 1)).toBe(3);       // (2+4)/2
    expect(c.pronostico(3, 1)).toBe(6);       // (4+6+8)/3
    expect(c.pronostico(3, 4)).toBe(6);       // plano hacia adelante
    expect(c.pronostico(-1, 1)).toBe(5);      // antes del primer dato: el arranque (2+4+6+8)/4
  });

  it('suavización exponencial simple (α = 0,5)', () => {
    // nivel: 25 → 17,5 → 18,75 → 24,375 → 32,1875
    const y = [10, 20, 30, 40];
    const c = correr('SES', y, { alfa: 0.5 }, estadoInicial(y));
    expect(c.pronostico(-1, 1)).toBe(25);
    expect(c.pronostico(0, 1)).toBe(17.5);
    expect(c.pronostico(2, 1)).toBe(24.375);
    expect(c.pronostico(3, 3)).toBe(32.1875);
    // Errores de un paso desde la 2.ª semana: 2,5; 11,25; 15,625 → ECM = 376,953125 / 3
    expect(errorCuadraticoMedio(y, c)).toBeCloseTo(376.953125 / 3, 10);
  });

  it('Holt con tendencia amortiguada (α = 0,5, β = 0,1, φ = 0,9)', () => {
    // Arranque: nivel 13, tendencia 2.
    // t=0: previsto 14,8; nivel 12,4; tendencia 0,1(12,4−13) + 0,9·0,9·2 = 1,56
    // t=1: previsto 13,804; nivel 12,902; tendencia 0,1(0,502) + 0,81·1,56 = 1,3138
    // A 2 semanas desde t=1: 12,902 + (0,9 + 0,81)·1,3138 = 15,148598
    const y = [10, 12, 14, 16, 18, 20, 22, 24];
    const c = correr('HOLT_AMORTIGUADO', y, { alfa: 0.5, beta: 0.1, phi: 0.9 }, estadoInicial(y));
    expect(c.pronostico(-1, 1)).toBeCloseTo(14.8, 10);
    expect(c.pronostico(0, 1)).toBeCloseTo(12.4 + 0.9 * 1.56, 10);
    expect(c.pronostico(1, 2)).toBeCloseTo(15.148598, 10);
  });

  it('Holt nunca pronostica ventas negativas', () => {
    const y = [40, 35, 30, 25, 20, 15, 10, 5, 0];
    const c = correr('HOLT_AMORTIGUADO', y, { alfa: 0.5, beta: 0.2, phi: 0.98 }, estadoInicial(y));
    expect(c.pronostico(8, 10)).toBe(0);
  });

  it('Croston-SBA (α = 0,5)', () => {
    // Arranque: tamaño (3+9)/2 = 6, intervalo 5/2 = 2,5.
    // t=1 (venta 3, intervalo 2): tamaño 4,5; intervalo 2,25 → 0,75 · 4,5 / 2,25 = 1,5
    // t=4 (venta 9, intervalo 3): tamaño 6,75; intervalo 2,625 → 0,75 · 6,75 / 2,625 = 1,928571...
    const y = [0, 3, 0, 0, 9];
    const c = correr('SBA', y, { alfa: 0.5 }, estadoInicial(y));
    expect(c.pronostico(1, 1)).toBeCloseTo(1.5, 10);
    expect(c.pronostico(3, 1)).toBeCloseTo(1.5, 10); // sin venta no cambia
    expect(c.pronostico(4, 1)).toBeCloseTo((0.75 * 6.75) / 2.625, 10);
  });

  it('TSB (α = 0,5, β = 0,2)', () => {
    // Arranque: tamaño 6, probabilidad 2/5 = 0,4.
    // probabilidad: 0,32 → 0,456 → 0,3648 → 0,29184 → 0,433472; tamaño: 6 → 4,5 → ... → 6,75
    const y = [0, 3, 0, 0, 9];
    const c = correr('TSB', y, { alfa: 0.5, beta: 0.2 }, estadoInicial(y));
    expect(c.pronostico(3, 1)).toBeCloseTo(0.29184 * 4.5, 10);
    expect(c.pronostico(4, 2)).toBeCloseTo(0.433472 * 6.75, 10);
  });

  it('el ajuste elige el parámetro de menor error cuadrático medio de la rejilla', () => {
    const y = [10, 30, 10, 30, 10, 30, 10, 30, 10, 30];
    const a = ajustar('SES', y);
    for (const p of REJILLAS.SES) {
      expect(a.ecm).toBeLessThanOrEqual(errorCuadraticoMedio(y, correr('SES', y, p, estadoInicial(y))) + 1e-12);
    }
    // Con una serie que oscula, conviene el nivel más estable (α pequeño)
    expect(a.parametros.alfa).toBe(0.02);
    // La rejilla de Holt nunca tiene β mayor que α
    expect(REJILLAS.HOLT_AMORTIGUADO.every((p) => p.beta! <= p.alfa!)).toBe(true);
  });
});

describe('Clasificación de la demanda (Syntetos, Boylan y Croston)', () => {
  it('los cuatro tipos y sin ventas', () => {
    expect(clasificar([5, 5, 5, 5])).toMatchObject({ clase: 'SUAVE', adi: 1, cv2: 0 });
    // promedio 5,5; varianza 20,25 → CV² = 20,25 / 30,25 = 0,669
    expect(clasificar([1, 10, 1, 10])).toMatchObject({ clase: 'ERRATICA', adi: 1 });
    expect(clasificar([1, 10, 1, 10]).cv2).toBeCloseTo(20.25 / 30.25, 12);
    expect(clasificar([0, 0, 5, 0, 0, 5])).toMatchObject({ clase: 'INTERMITENTE', adi: 3, cv2: 0 });
    // promedio 10,5; varianza 90,25 → CV² 0,819
    expect(clasificar([0, 0, 1, 0, 0, 20])).toMatchObject({ clase: 'IRREGULAR', adi: 3 });
    expect(clasificar([0, 0])).toEqual({ clase: 'SIN_DEMANDA', adi: null, cv2: null, semanasConDemanda: 0 });
  });

  it('los cortes: ADI 1,32 y CV² 0,49', () => {
    // 4 semanas con venta de 5: ADI 1,25 (frecuente); 3 de 4: 1,33 (ya no)
    expect(clasificar([2, 2, 2, 2, 0]).clase).toBe('SUAVE');
    expect(clasificar([2, 2, 2, 0]).clase).toBe('INTERMITENTE');
  });
});

describe('Métricas de error', () => {
  const reales = [10, 0, 20, 5];
  const pron = [8, 2, 25, 5];
  it('MAE, MAPE (solo semanas con venta), WAPE, sesgo y MASE', () => {
    expect(mae(reales, pron)).toBe(2.25);                       // (2+2+5+0)/4
    expect(mape(reales, pron)).toBeCloseTo(15, 12);              // (20 % + 25 % + 0 %)/3; la semana sin venta no cuenta
    expect(wape(reales, pron)).toBeCloseTo((9 / 35) * 100, 12);
    expect(sesgo(reales, pron)).toBe(1.25);                      // (−2 + 2 + 5 + 0)/4
    expect(escalaMase([3, 5, 4, 8])).toBeCloseTo(7 / 3, 12);     // (2+1+4)/3
    expect(mase(reales, pron, 7 / 3)).toBeCloseTo(2.25 / (7 / 3), 12);
  });
  it('casos sin datos', () => {
    expect(mae([], [])).toBeNull();
    expect(mape([0, 0], [1, 1])).toBeNull();
    expect(wape([0, 0], [1, 1])).toBeNull();
    expect(sesgo([], [])).toBeNull();
    expect(escalaMase([4])).toBeNull();
    expect(escalaMase([4, 4, 4])).toBeNull();
    expect(mase([1], [1], null)).toBeNull();
    expect(() => mae([1], [])).toThrow();
  });
});

describe('Estadística', () => {
  it('normal acumulada e inversa (referencia: Python statistics.NormalDist)', () => {
    expect(normalAcumulada(1.96)).toBeCloseTo(0.9750021048517796, 7);
    expect(normalAcumulada(-1)).toBeCloseTo(0.15865525393145707, 7);
    expect(normalAcumulada(3.5)).toBeCloseTo(0.9997673709209645, 7);
    expect(erfc(0)).toBeCloseTo(1, 7);
    expect(normalInversa(0.5)).toBeCloseTo(0, 9);
    expect(normalInversa(0.9)).toBeCloseTo(1.2815515655446008, 8);
    expect(normalInversa(0.95)).toBeCloseTo(1.6448536269514715, 8);
    expect(normalInversa(0.975)).toBeCloseTo(1.9599639845400536, 8);
    expect(normalInversa(0.99)).toBeCloseTo(2.3263478740408408, 8);
    expect(normalInversa(0.999)).toBeCloseTo(3.090232306167813, 8);
    expect(normalInversa(0.01)).toBeCloseTo(-2.3263478740408408, 8);
    expect(() => normalInversa(1)).toThrow();
  });

  it('Wilcoxon sin empates', () => {
    // Rangos 1..10; W+ = 1+3+4+6+7+8+10 = 39, W− = 2+5+9 = 16; z = 11,5/√96,25
    const dif = [1, -2, 3, 4, -5, 6, 7, 8, -9, 10];
    const w = wilcoxon(dif, dif.map(() => 0));
    expect(w).toMatchObject({ n: 10, ceros: 0, wMas: 39, wMenos: 16 });
    expect(w.z).toBeCloseTo(1.1721885403065389, 10);
    expect(w.p).toBeCloseTo(0.2411213682774183, 6);
  });

  it('Wilcoxon con empates y una diferencia cero', () => {
    // |d| = 1,1,1 → rango 2; 2,2,2 → rango 5; W+ = 46, W− = 9; corrección por empates (2 grupos de 3) = 48/48 = 1
    const a = [1, 1, -1, 2, 2, 2, -3, 4, 5, 6, 0].map((d) => d + 10);
    const w = wilcoxon(a, a.map(() => 10));
    expect(w).toMatchObject({ n: 10, ceros: 1, wMas: 46, wMenos: 9, medianaDiferencias: 2 });
    expect(w.z).toBeCloseTo(1.8955674224406718, 10);
    expect(w.p).toBeCloseTo(0.05801726846742772, 6);
    expect(w.r).toBeCloseTo(1.8955674224406718 / Math.sqrt(10), 10);
    expect(() => wilcoxon([1, 2], [0, 0])).toThrow();
    expect(() => wilcoxon([1], [1, 2])).toThrow();
  });
});

describe('Motor de pronóstico (selección por validación)', () => {
  it('serie constante: gana el primer modelo sin error y el pronóstico es la misma venta', () => {
    const p = pronosticar(new Array(20).fill(5));
    expect(p).toMatchObject({ clase: 'SUAVE', historiaCorta: false, semanas: 20, semanasValidacion: 6 });
    expect(p.elegido.modelo).toBe('SES');
    expect(p.elegido.maeValidacion).toBeCloseTo(0, 12);
    expect(p.elegido.pronostico.map((x) => +x.toFixed(9))).toEqual([5, 5, 5, 5]);
    expect(p.elegido.sigma).toBeCloseTo(0, 12);
    expect(p.promedioMovil.parametros).toEqual({ ventana: 4 });
    // Croston-SBA pronostica de menos con demanda constante (su corrección resta α/2)
    expect(p.modelos.find((m) => m.modelo === 'SBA')!.pronostico[0]).toBeLessThan(5);
    expect(p.modelos).toHaveLength(7);
  });

  it('serie con tendencia: elige Holt y el pronóstico sube', () => {
    const y = Array.from({ length: 30 }, (_, i) => 10 + 2 * i);
    const p = pronosticar(y);
    expect(p.elegido.modelo).toBe('HOLT_AMORTIGUADO');
    expect(p.elegido.pronostico[3]).toBeGreaterThan(p.elegido.pronostico[0]);
    expect(p.elegido.maeValidacion!).toBeLessThan(p.promedioMovil.maeValidacion!);
  });

  it('demanda intermitente: se clasifica y los métodos de Croston pronostican la tasa media', () => {
    const y = Array.from({ length: 40 }, (_, i) => (i % 4 === 3 ? 6 : 0));
    const p = pronosticar(y);
    expect(p.clase).toBe('INTERMITENTE');
    expect(p.adi).toBe(4);
    const tsb = p.modelos.find((m) => m.modelo === 'TSB')!;
    expect(tsb.pronostico[0]).toBeGreaterThan(1.2);
    expect(tsb.pronostico[0]).toBeLessThan(1.8);
    // MAPE solo con las semanas con venta
    expect(p.elegido.mapeValidacion).not.toBeNull();
  });

  it('historia corta: promedio móvil de lo que haya, sin validación', () => {
    const p = pronosticar([3, 5]);
    expect(p).toMatchObject({ historiaCorta: true, semanasValidacion: 0 });
    expect(p.elegido).toMatchObject({ modelo: 'PROMEDIO_MOVIL', parametros: { ventana: 2 }, maeValidacion: null, pronostico: [4, 4, 4, 4] });
    expect(p.elegido.sigma).toBe(2); // único error de un paso: 5 − 3
    const vacio = pronosticar([], { horizonte: 2 });
    expect(vacio).toMatchObject({ clase: 'SIN_DEMANDA', historiaCorta: true });
    expect(vacio.elegido.pronostico).toEqual([0, 0]);
  });

  it('usa como máximo las últimas 156 semanas y siempre da el mismo resultado', () => {
    const y = Array.from({ length: 200 }, (_, i) => (i * 37) % 11);
    const a = pronosticar(y, { horizonte: 6 });
    expect(a.semanas).toBe(MAXIMO_SEMANAS);
    expect(a.elegido.pronostico).toHaveLength(6);
    expect(pronosticar(y, { horizonte: 6 })).toEqual(a);
    expect(pronosticar(y.slice(-MAXIMO_SEMANAS), { horizonte: 6 })).toEqual(a);
  });

  it('el error de validación sale de pronósticos hechos solo con el pasado', () => {
    // Una semana atípica al final solo cambia el error de los pronósticos que la incluyen como real
    const base = Array.from({ length: 30 }, (_, i) => 20 + ((i * 7) % 5));
    const otra = [...base.slice(0, -1), 500];
    const a = pronosticar(base), b = pronosticar(otra);
    // Con la semana atípica el error de validación sube, pero solo por ese último valor
    const ses = (p: typeof a) => p.modelos.find((m) => m.modelo === 'SES')!;
    expect(ses(b).maeValidacion!).toBeGreaterThan(ses(a).maeValidacion!);
    // El MAE de validación del promedio móvil de 4 semanas se puede recalcular a mano sin mirar el futuro
    const V = a.semanasValidacion, n = base.length;
    let suma = 0, cuenta = 0;
    for (let t = n - V - 1; t < n - 1; t++) {
      for (let h = 1; h <= 4 && t + h < n; h++) {
        const ventana = base.slice(Math.max(0, t - 3), t + 1);
        suma += Math.abs(base[t + h] - ventana.reduce((s, x) => s + x, 0) / ventana.length);
        cuenta++;
      }
    }
    expect(a.modelos.find((m) => m.modelo === 'PROMEDIO_MOVIL' && m.parametros.ventana === 4)!.maeValidacion).toBeCloseTo(suma / cuenta, 10);
  });
});

describe('Pedido sugerido (revisión periódica)', () => {
  it('reparte el pronóstico en el período de protección', () => {
    expect(demandaEnSemanas([10, 20, 30], 1.5)).toBe(20);   // 10 + la mitad de 20
    expect(demandaEnSemanas([5], 3)).toBe(15);              // repite la última semana conocida
    expect(demandaEnSemanas([5], 0)).toBe(0);
    expect(demandaEnSemanas([], 2)).toBe(0);
    expect(horizonteNecesario(7, 7)).toBe(4);
    expect(horizonteNecesario(30, 7)).toBe(6);              // 37 días = 5,3 semanas → 6
  });

  it('cantidad con el stock de seguridad calculado', () => {
    // P = 14 días = 2 semanas; demanda 20; SS = 1,6449 × 4 × √2 = 9,3047; objetivo 29,3047; posición 15 → pide 15
    const r = calcularReposicion({ pronostico: [10, 10, 10, 10], sigma: 4, diasEntrega: 7, diasRevision: 7, nivelServicio: 95,
      stockMinimo: 5, stock: 12, enTransito: 3, porRecibir: 0 });
    expect(r).toMatchObject({ diasProteccion: 14, semanasProteccion: 2, demandaProteccion: 20, z: 1.645, stockSeguridadCalculado: 9.3,
      stockSeguridad: 9.3, usaStockMinimo: false, objetivo: 29.3, posicion: 15, cantidad: 15 });
  });

  it('el stock de seguridad nunca es menor que el stock mínimo', () => {
    // SS calculado 9,30 < mínimo 12 → objetivo 20 + 12 = 32; posición 15 → exactamente 17 (sin pedir una de más)
    const r = calcularReposicion({ pronostico: [10, 10, 10, 10], sigma: 4, diasEntrega: 7, diasRevision: 7, nivelServicio: 95,
      stockMinimo: 12, stock: 12, enTransito: 0, porRecibir: 3 });
    expect(r).toMatchObject({ stockSeguridad: 12, usaStockMinimo: true, objetivo: 32, cantidad: 17 });
  });

  it('no pide cuando la posición alcanza, y prorratea días que no son semanas completas', () => {
    expect(calcularReposicion({ pronostico: [10], sigma: 0, diasEntrega: 3, diasRevision: 7, nivelServicio: 95,
      stockMinimo: 0, stock: 50, enTransito: 0, porRecibir: 0 })).toMatchObject({ demandaProteccion: 14.29, cantidad: 0 });
    // Sin stock: pide la demanda de 10/7 semanas (14,29) redondeada hacia arriba
    expect(calcularReposicion({ pronostico: [10], sigma: 0, diasEntrega: 3, diasRevision: 7, nivelServicio: 95,
      stockMinimo: 0, stock: 0, enTransito: 0, porRecibir: 0 }).cantidad).toBe(15);
  });
});

describe('Simulación del inventario', () => {
  const plan = (k: number) => Array.from({ length: k }, () => ({ demandaProteccion: 20, sigma: 0 }));
  it('demanda estable: atiende todo', () => {
    // Objetivo 20 (L = R = 1). Stock al final de cada semana: 10, 0, 0, 0; pide 10 en las semanas 2 a 4
    const r = simularInventario([10, 10, 10, 10], plan(4), { semanasEntrega: 1, semanasRevision: 1, z: 0 });
    expect(r).toEqual({ demanda: 40, atendida: 40, tasaServicio: 1, semanasConFaltante: 0, inventarioPromedio: 2.5, unidadesPedidas: 30, pedidos: 3 });
  });
  it('un pico de demanda: se pierde lo que falta', () => {
    // Semana 2: hay 10 y piden 30 → se pierden 20; se atienden 10 + 10 + 10 + 10 = 40 de 60
    const r = simularInventario([10, 30, 10, 10], plan(4), { semanasEntrega: 1, semanasRevision: 1, z: 0 });
    expect(r).toMatchObject({ demanda: 60, atendida: 40, semanasConFaltante: 1, inventarioPromedio: 2.5 });
    expect(r.tasaServicio).toBeCloseTo(40 / 60, 12);
  });
  it('el stock de seguridad sube el servicio y el inventario', () => {
    const d = [10, 30, 10, 10];
    const p = d.map(() => ({ demandaProteccion: 20, sigma: 5 }));
    const sin = simularInventario(d, p, { semanasEntrega: 1, semanasRevision: 1, z: 0 });
    const con = simularInventario(d, p, { semanasEntrega: 1, semanasRevision: 1, z: 1.645 });
    expect(con.tasaServicio!).toBeGreaterThan(sin.tasaServicio!);
    expect(con.inventarioPromedio).toBeGreaterThan(sin.inventarioPromedio);
  });
  it('entrega inmediata, revisión cada 2 semanas y casos límite', () => {
    const r = simularInventario([5, 5, 5, 5], [0, 0, 0, 0].map(() => ({ demandaProteccion: 10, sigma: 0 })), { semanasEntrega: 0, semanasRevision: 2, z: 0 });
    expect(r).toMatchObject({ atendida: 20, pedidos: 1, unidadesPedidas: 10 });
    expect(simularInventario([], [], { semanasEntrega: 1, semanasRevision: 1, z: 0 })).toMatchObject({ tasaServicio: null, inventarioPromedio: 0 });
    expect(() => simularInventario([1], [], { semanasEntrega: 1, semanasRevision: 1, z: 0 })).toThrow();
  });
});
