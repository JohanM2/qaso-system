// Evaluación del pronóstico con Online Retail II: informe, tablas y gráficas.
//
// Uso (carpeta backend/): npm run prediccion:evaluar [-- --muestra 200]
// Necesita los datos preparados (npm run prediccion:preparar). Escribe en evaluacion/resultados/:
// - evaluacion.txt: el informe completo, en texto;
// - resumen.json: todas las cifras del informe;
// - metricas_por_producto.csv: el error de cada producto con el motor y con el promedio móvil;
// - grafica_*.svg: las gráficas para el documento de grado.
// El cálculo es determinista: con los mismos datos da siempre las mismas cifras.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLASES, NOMBRE_CLASE, type ClaseDemanda } from '../src/prediccion/clasificacion.js';
import { NOMBRE_MODELO, type NombreModelo } from '../src/prediccion/modelos.js';
import { HORIZONTE as HORIZONTE_MOTOR, MINIMO_SEMANAS, SEMANAS_VALIDACION } from '../src/prediccion/pronostico.js';
import { celda, leerDatos, type Preparacion } from './datos.js';
import {
  compararConPromedioMovil, eleccionesPorClase, evaluarProductos, HISTORIA_MINIMA, HORIZONTE, METODOS, metricasProducto,
  NIVELES_SERVICIO, NOMBRE_METODO, resumir, SEMANAS_ACTIVIDAD, SEMANAS_ENTREGA, SEMANAS_PRUEBA, SEMANAS_REVISION, simularMetodo,
  type Comparacion, type FuenteSigma, type Metodo, type ProductoEvaluado, type ResultadoInventario, type ResumenMetodo
} from './evaluacion.js';
import { barrasHorizontales, barrasPareadas, COLOR, formatoEs, lineas } from './graficas.js';
import type { DemandaSemanal } from './limpieza.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));

/** Niveles de servicio de la curva de la simulación (además de los de la tabla). */
export const NIVELES_CURVA = [80, 85, 90, 95, 97.5, 99] as const;

export interface ResumenEvaluacion {
  generado: string;
  segundos: number;
  datos: Omit<Preparacion, 'semanas' | 'cerradas' | 'codigosExcluidos'> & { primeraSemana: string; ultimaSemana: string; semanasAbiertas: number; cerradas: string[] };
  diseno: {
    inicioPrueba: string; semanasPrueba: number; historiaMinima: number; semanasActividad: number; horizonte: number;
    semanasValidacion: number; minimoSemanas: number; productosElegibles: number; productosEvaluados: number; muestra: number | null;
    semanasEntrega: number; semanasRevision: number;
  };
  /** Por método: horizonte 1, cada horizonte y todos juntos. */
  metodos: Record<Metodo, { h1: ResumenMetodo; porHorizonte: ResumenMetodo[]; todos: ResumenMetodo }>;
  porClase: { clase: ClaseDemanda; productos: number; motor: ResumenMetodo; base: ResumenMetodo }[];
  comparaciones: Comparacion[];
  elecciones: Record<string, Record<string, number>>;
  inventario: Record<FuenteSigma, ResultadoInventario[]>;
  /** Para cada nivel buscado: servicio logrado por el motor y el inventario que necesitaría el promedio móvil para lo mismo. */
  igualServicio: { nivelServicio: number; servicio: number; inventarioMotor: number; inventarioBase: number | null }[];
}

/** Inventario de una curva (servicio → inventario) en un servicio dado, por interpolación lineal; null fuera de la curva. */
export function inventarioEnServicio(curva: readonly ResultadoInventario[], servicio: number): number | null {
  const o = [...curva].sort((a, b) => a.tasaServicio - b.tasaServicio);
  for (let i = 1; i < o.length; i++) {
    const a = o[i - 1], b = o[i];
    if (servicio >= a.tasaServicio && servicio <= b.tasaServicio) {
      const t = b.tasaServicio === a.tasaServicio ? 0 : (servicio - a.tasaServicio) / (b.tasaServicio - a.tasaServicio);
      return a.valorInventario + t * (b.valorInventario - a.valorInventario);
    }
  }
  return null;
}

export function calcularResumen(demanda: DemandaSemanal, preparacion: Preparacion, productos: ProductoEvaluado[], inicio: number,
  elegibles: number, muestra: number | null, segundos: number, ahora: Date): ResumenEvaluacion {
  const metodos = Object.fromEntries(METODOS.map((m) => [m, {
    h1: resumir(productos, m, 1),
    porHorizonte: Array.from({ length: HORIZONTE }, (_, i) => resumir(productos, m, i + 1)),
    todos: resumir(productos, m, null)
  }])) as ResumenEvaluacion['metodos'];
  const porClase = CLASES.flatMap((clase) => {
    const ps = productos.filter((p) => p.clase === clase);
    return ps.length ? [{ clase, productos: ps.length, motor: resumir(ps, 'MOTOR', null), base: resumir(ps, 'PROMEDIO_MOVIL', null) }] : [];
  });
  const niveles = [...new Set([...NIVELES_SERVICIO, ...NIVELES_CURVA])].sort((a, b) => a - b);
  const inventario = Object.fromEntries((['MUESTRA', 'MAYOR'] as const).map((f) => [f,
    niveles.flatMap((n) => (['MOTOR', 'PROMEDIO_MOVIL'] as const).map((m) => simularMetodo(productos, m, n, f)))])) as ResumenEvaluacion['inventario'];
  const curvaBase = inventario.MUESTRA.filter((x) => x.metodo === 'PROMEDIO_MOVIL');
  const igualServicio = NIVELES_SERVICIO.map((n) => {
    const m = inventario.MUESTRA.find((x) => x.metodo === 'MOTOR' && x.nivelServicio === n)!;
    return { nivelServicio: n, servicio: m.tasaServicio, inventarioMotor: m.valorInventario, inventarioBase: inventarioEnServicio(curvaBase, m.tasaServicio) };
  });
  const { semanas: _s, cerradas: _c, codigosExcluidos: _x, ...resto } = preparacion;
  return {
    generado: ahora.toISOString(),
    segundos,
    datos: { ...resto, primeraSemana: demanda.semanas[0], ultimaSemana: demanda.semanas.at(-1)!, semanasAbiertas: demanda.semanas.length, cerradas: demanda.cerradas },
    diseno: {
      inicioPrueba: demanda.semanas[inicio], semanasPrueba: SEMANAS_PRUEBA, historiaMinima: HISTORIA_MINIMA, semanasActividad: SEMANAS_ACTIVIDAD,
      horizonte: HORIZONTE, semanasValidacion: SEMANAS_VALIDACION, minimoSemanas: MINIMO_SEMANAS, productosElegibles: elegibles,
      productosEvaluados: productos.length, muestra, semanasEntrega: SEMANAS_ENTREGA, semanasRevision: SEMANAS_REVISION
    },
    metodos,
    porClase,
    comparaciones: productos.length >= 10 ? [compararConPromedioMovil(productos, 'MAE'), compararConPromedioMovil(productos, 'MASE')] : [],
    elecciones: eleccionesPorClase(productos),
    inventario,
    igualServicio
  };
}

// ---------- Texto del informe ----------

const f1 = (n: number) => (Number.isFinite(n) ? formatoEs(n, 1) : '—');
const f2 = (n: number) => (Number.isFinite(n) ? formatoEs(n, 2) : '—');
const f3 = (n: number) => (Number.isFinite(n) ? formatoEs(n, 3) : '—');
const entero = (n: number) => n.toLocaleString('es-CO');
const pct = (n: number) => f1(n * 100) + ' %';
const libras = (n: number) => '£ ' + Math.round(n).toLocaleString('es-CO');
const cambio = (nuevo: number, base: number) => f1(((nuevo - base) / base) * 100) + ' %';

function tabla(encabezados: string[], filas: string[][], alineacion: ('i' | 'd')[] = []): string {
  const anchos = encabezados.map((h, i) => Math.max(h.length, ...filas.map((f) => f[i].length)));
  const linea = (f: string[]) => f.map((c, i) => ((alineacion[i] ?? (i === 0 ? 'i' : 'd')) === 'i' ? c.padEnd(anchos[i]) : c.padStart(anchos[i]))).join('  ');
  return [linea(encabezados), anchos.map((a) => '─'.repeat(a)).join('  '), ...filas.map(linea)].map((l) => '  ' + l).join('\n');
}

const filaMetodo = (r: ResumenMetodo, nombre: string) =>
  [nombre, f2(r.mae), f1(r.mape) + ' %', f1(r.wape) + ' %', f3(r.mase), f3(r.maseMediana), f2(r.sesgo)];
const ENCABEZADO_METODO = ['Método', 'MAE', 'MAPE', 'WAPE', 'MASE medio', 'MASE mediana', 'Sesgo'];

export function textoInforme(r: ResumenEvaluacion): string {
  const d = r.datos, z = r.diseno;
  const motor = r.metodos.MOTOR, base = r.metodos.PROMEDIO_MOVIL;
  const s: string[] = [];
  s.push('QASO SYSTEM · Evaluación del pronóstico de demanda con datos reales');
  s.push('='.repeat(78));
  s.push(`Generado: ${r.generado} · cálculo: ${f1(r.segundos)} s · Node.js ${process.version} · ${os.cpus().length} núcleos`);
  if (z.muestra) s.push(`ATENCIÓN: corrida de prueba con una muestra de ${z.muestra} productos; no es el resultado oficial.`);
  s.push('');
  s.push('1. Datos');
  s.push(`  Fuente:   ${d.fuente}`);
  s.push(`  Cita:     ${d.cita}`);
  s.push(`  Licencia: ${d.licencia}`);
  s.push(`  Archivo:  ${d.archivo} · SHA-256 ${d.sha256}`);
  s.push(`  Filas leídas: ${entero(d.filasLeidas)}. Limpieza (en este orden):`);
  for (const x of d.reglas) s.push(`    − ${entero(x.lineas).padStart(7)}  ${x.descripcion}`);
  s.push(`  Filas válidas: ${entero(d.filasValidas)} ventas de ${entero(d.productos)} productos.`);
  s.push(`  Semanas (lunes a domingo): ${d.semanasAbiertas} con ventas, del ${d.primeraSemana} a la semana del ${d.ultimaSemana}.`);
  s.push(`  Semanas sin ninguna venta en la tienda (cierre de fin de año, se quitan de las series): ${d.cerradas.join(', ')}.`);
  s.push('');
  s.push('2. Diseño de la evaluación');
  s.push(`  Prueba: las últimas ${z.semanasPrueba} semanas, desde la del ${z.inicioPrueba}.`);
  s.push(`  Productos: al menos ${z.historiaMinima} semanas desde su primera venta hasta el inicio de la prueba y alguna venta`);
  s.push(`  en las ${z.semanasActividad} semanas anteriores (seguían activos). Cumplen ${entero(z.productosElegibles)}; se evaluaron ${entero(z.productosEvaluados)}.`);
  s.push('  Origen móvil: en cada semana de la prueba el motor se ejecuta de nuevo, completo, solo con lo vendido hasta');
  s.push(`  la semana anterior, y pronostica de 1 a ${z.horizonte} semanas. Dentro de cada ejecución, la elección del modelo usa las`);
  s.push(`  últimas ${z.semanasValidacion} semanas de la historia como validación (parámetros estimados sin ellas).`);
  s.push('  Línea base: promedio móvil con la ventana (4, 8 o 12 semanas) que mejor le fue en la misma validación.');
  s.push('  Métricas por producto, promediadas sobre los productos. MAPE solo con las semanas con venta (no existe con 0);');
  s.push('  WAPE = Σ|error| ÷ Σ venta de todos los productos; MASE = MAE ÷ error del pronóstico ingenuo en la historia.');
  s.push('  Sesgo = promedio de (pronóstico − real): positivo = se pronosticó de más.');
  s.push('');
  s.push('3. Resultado principal: pronóstico a 1 semana');
  s.push(tabla(ENCABEZADO_METODO, METODOS.map((m) => filaMetodo(r.metodos[m].h1, NOMBRE_METODO[m]))));
  s.push('');
  s.push(`  Motor frente al promedio móvil (1 semana): MAE ${cambio(motor.h1.mae, base.h1.mae)}, WAPE ${cambio(motor.h1.wape, base.h1.wape)},`);
  s.push(`  MASE medio ${cambio(motor.h1.mase, base.h1.mase)}, MAPE ${cambio(motor.h1.mape, base.h1.mape)} (negativo = el motor se equivoca menos).`);
  s.push('');
  s.push(`4. Todos los horizontes juntos (1 a ${z.horizonte} semanas)`);
  s.push(tabla(ENCABEZADO_METODO, METODOS.map((m) => filaMetodo(r.metodos[m].todos, NOMBRE_METODO[m]))));
  s.push('');
  s.push('  Por horizonte, motor (M) y promedio móvil (PM):');
  s.push(tabla(['Semanas', 'MAE M', 'MAE PM', 'MAPE M', 'MAPE PM', 'WAPE M', 'WAPE PM', 'MASE M', 'MASE PM'],
    motor.porHorizonte.map((m, i) => {
      const b = base.porHorizonte[i];
      return [String(i + 1), f2(m.mae), f2(b.mae), f1(m.mape) + ' %', f1(b.mape) + ' %', f1(m.wape) + ' %', f1(b.wape) + ' %', f3(m.mase), f3(b.mase)];
    })));
  s.push('');
  s.push('5. Por tipo de demanda (clasificación de Syntetos y Boylan con la historia anterior a la prueba; todos los horizontes)');
  s.push(tabla(['Tipo', 'Productos', 'MASE M', 'MASE PM', 'WAPE M', 'WAPE PM', 'MAPE M', 'MAPE PM'],
    r.porClase.map((c) => [NOMBRE_CLASE[c.clase], entero(c.productos), f3(c.motor.mase), f3(c.base.mase), f1(c.motor.wape) + ' %', f1(c.base.wape) + ' %',
      f1(c.motor.mape) + ' %', f1(c.base.mape) + ' %'])));
  s.push('');
  s.push('6. ¿La diferencia es estadísticamente significativa? Prueba de Wilcoxon de rangos con signo, pareada por producto');
  s.push('   (error de cada producto con el motor contra su error con el promedio móvil; todos los horizontes; α = 0,05)');
  for (const c of r.comparaciones) {
    const w = c.prueba;
    const sig = w.p < 0.05;
    s.push(`  ${c.metrica}: el motor tuvo menor error en ${entero(c.gana)} productos, igual en ${entero(c.empata)} y mayor en ${entero(c.pierde)}.`);
    s.push(`    n = ${entero(w.n)}, W+ = ${entero(w.wMas)}, W− = ${entero(w.wMenos)}, z = ${f3(w.z)}, p = ${w.p < 0.0001 ? '< 0,0001' : formatoEs(w.p, 4)}, ` +
      `efecto r = ${f3(w.r)}, mediana de la diferencia = ${formatoEs(w.medianaDiferencias, 4)}.`);
    s.push(`    ${sig ? 'Significativa' : 'No significativa'}: ${sig ? (w.z < 0 ? 'el motor se equivoca menos que el promedio móvil.' : 'el promedio móvil se equivoca menos que el motor.') : 'no hay evidencia de que un método sea mejor que el otro.'}`);
  }
  s.push('');
  s.push('7. Modelos que eligió el motor (todas las semanas de prueba de todos los productos)');
  const modelos: NombreModelo[] = ['SES', 'HOLT_AMORTIGUADO', 'SBA', 'TSB'];
  s.push(tabla(['Tipo', ...modelos.map((m) => NOMBRE_MODELO[m])], Object.entries(r.elecciones)
    .sort(([a], [b]) => CLASES.indexOf(a as ClaseDemanda) - CLASES.indexOf(b as ClaseDemanda))
    .map(([clase, cuenta]) => {
      const total = Object.values(cuenta).reduce((x, y) => x + y, 0);
      return [NOMBRE_CLASE[clase as ClaseDemanda], ...modelos.map((m) => f1(((cuenta[m] ?? 0) / total) * 100) + ' %')];
    })));
  s.push('');
  s.push('8. Simulación del inventario en las semanas de prueba');
  s.push(`  Política de revisión periódica: se revisa cada ${z.semanasRevision} semana y el proveedor entrega en ${z.semanasEntrega} (supuesto). En cada revisión se`);
  s.push('  pide hasta el objetivo = demanda pronosticada en 2 semanas + z × σ × √2. Lo que falta se pierde (venta perdida).');
  s.push('  Servicio = demanda atendida ÷ demanda (fill rate). Inventario = Σ (stock promedio × precio mediano), en libras.');
  const tablaInv = (lista: ResultadoInventario[], niveles: readonly number[]) => tabla(
    ['Nivel buscado', 'Servicio M', 'Servicio PM', 'Semanas con faltante M', 'PM', 'Inventario M', 'Inventario PM', 'Diferencia'],
    niveles.map((n) => {
      const m = lista.find((x) => x.nivelServicio === n && x.metodo === 'MOTOR')!, b = lista.find((x) => x.nivelServicio === n && x.metodo === 'PROMEDIO_MOVIL')!;
      return [f1(n) + ' %', pct(m.tasaServicio), pct(b.tasaServicio), pct(m.semanasConFaltante), pct(b.semanasConFaltante),
        libras(m.valorInventario), libras(b.valorInventario), cambio(m.valorInventario, b.valorInventario)];
    }));
  s.push('  a) σ = desviación de los errores de un paso dentro de la muestra (diseño definido antes de la evaluación):');
  s.push(tablaInv(r.inventario.MUESTRA, NIVELES_SERVICIO));
  s.push('');
  s.push('  b) Análisis de sensibilidad definido DESPUÉS de ver (a): σ = la mayor entre la de la muestra y la de los errores');
  s.push('     de la validación (fuera de la muestra). Usa los mismos datos de prueba, así que no es una prueba independiente:');
  s.push(tablaInv(r.inventario.MAYOR, NIVELES_SERVICIO));
  s.push('');
  s.push('  c) A igual servicio (con σ como en a): inventario que necesitaría el promedio móvil para atender la misma');
  s.push('     fracción de la demanda que el motor, leído en su curva (interpolación lineal entre niveles simulados):');
  s.push(tabla(['Nivel buscado', 'Servicio del motor', 'Inventario motor', 'Inventario PM a igual servicio', 'Diferencia'],
    r.igualServicio.map((x) => [f1(x.nivelServicio) + ' %', pct(x.servicio), libras(x.inventarioMotor),
      x.inventarioBase === null ? 'fuera de la curva' : libras(x.inventarioBase), x.inventarioBase === null ? '—' : cambio(x.inventarioMotor, x.inventarioBase)])));
  s.push('');
  s.push('  Curva completa en grafica_servicio_inventario.svg y resumen.json.');
  s.push('');
  s.push('9. Limitaciones');
  s.push('  - Un solo negocio (tienda en línea de regalos del Reino Unido, muchos clientes mayoristas); otros negocios pueden diferir.');
  s.push('  - No se modela la estacionalidad anual: hay 2 años de datos y la prueba cae en la temporada de fin de año.');
  s.push('  - El tiempo de entrega de la simulación (1 semana) es un supuesto: el conjunto no trae datos de compras.');
  s.push('  - El stock de seguridad supone errores normales e independientes entre semanas; con demanda irregular eso');
  s.push('    subestima el riesgo (ver el nivel de servicio logrado frente al buscado en la sección 8).');
  s.push('  - Las ventas registradas son la demanda atendida: cuando la tienda no tuvo stock, la demanda real pudo ser mayor.');
  s.push('');
  return s.join('\n');
}

// ---------- Gráficas ----------

export function graficas(r: ResumenEvaluacion, productos: ProductoEvaluado[], demanda: DemandaSemanal, inicio: number): Record<string, string> {
  const salida: Record<string, string> = {};
  const nota = `Online Retail II (UCI, CC BY 4.0) · ${entero(r.diseno.productosEvaluados)} productos · ${r.diseno.semanasPrueba} semanas de prueba desde ${r.diseno.inicioPrueba}`;
  const orden = [...METODOS].sort((a, b) => r.metodos[a].todos.mase - r.metodos[b].todos.mase);
  salida['grafica_mase_por_metodo.svg'] = barrasHorizontales({
    titulo: 'Error escalado (MASE medio) por método · menor es mejor',
    descripcion: 'Barras horizontales con el MASE medio de cada método en todas las semanas de prueba y los horizontes de 1 a 4 semanas. ' +
      orden.map((m) => `${NOMBRE_METODO[m]}: ${f3(r.metodos[m].todos.mase)}`).join('; ') + '.',
    nota: nota + ' · 1,0 = igual al pronóstico ingenuo',
    barras: orden.map((m) => ({ etiqueta: NOMBRE_METODO[m], valor: r.metodos[m].todos.mase, destacada: m === 'MOTOR' ? 'motor' : m === 'PROMEDIO_MOVIL' ? 'base' : undefined })),
    formato: (v) => f2(v)
  });
  salida['grafica_por_tipo_demanda.svg'] = barrasPareadas({
    titulo: 'MASE medio por tipo de demanda · menor es mejor',
    descripcion: 'Para cada tipo de demanda, el MASE medio del motor y del promedio móvil. ' +
      r.porClase.map((c) => `${NOMBRE_CLASE[c.clase]} (${c.productos} productos): motor ${f3(c.motor.mase)}, promedio móvil ${f3(c.base.mase)}`).join('; ') + '.',
    nota,
    grupos: r.porClase.map((c) => ({ etiqueta: `${NOMBRE_CLASE[c.clase]} (${entero(c.productos)})`, motor: c.motor.mase, base: c.base.mase })),
    formato: (v) => f2(v)
  });
  const curva = (m: Metodo) => r.inventario.MUESTRA.filter((x) => x.metodo === m && (NIVELES_CURVA as readonly number[]).includes(x.nivelServicio))
    .map((x) => ({ x: x.valorInventario / 1000, y: x.tasaServicio * 100, etiqueta: m === 'MOTOR' && [80, 95].includes(x.nivelServicio) ? `buscado ${f1(x.nivelServicio)} %` : undefined }));
  salida['grafica_servicio_inventario.svg'] = lineas({
    titulo: 'Servicio logrado frente al inventario necesario · más arriba y a la izquierda es mejor',
    descripcion: 'Cada punto es una simulación con un nivel de servicio buscado (80 a 99 %). Eje horizontal: valor del inventario promedio en miles de libras; ' +
      'eje vertical: porcentaje de la demanda atendida. ' + (['MOTOR', 'PROMEDIO_MOVIL'] as const).map((m) => `${NOMBRE_METODO[m]}: ` +
      curva(m).map((p) => `${f1(p.y)} % con £${f1(p.x)} mil`).join(', ')).join('. ') + '.',
    nota: nota + ' · entrega 1 semana, revisión semanal',
    series: [
      { nombre: 'Motor', color: COLOR.motor, puntos: curva('MOTOR'), marcadores: true, etiquetaFinal: 'abajo' },
      { nombre: 'Promedio móvil', color: COLOR.base, puntos: curva('PROMEDIO_MOVIL'), marcadores: true, etiquetaFinal: 'arriba' }
    ],
    ejeX: { titulo: 'Valor del inventario promedio (miles de libras)', formato: (v) => formatoEs(v, 0) },
    // Una curva de intercambio no necesita empezar en 0: se acerca el eje a los datos para ver la diferencia
    ejeY: {
      titulo: 'Demanda atendida (%)', formato: (v) => formatoEs(v, 0),
      min: Math.floor(Math.min(...curva('MOTOR').map((p) => p.y), ...curva('PROMEDIO_MOVIL').map((p) => p.y)) - 1),
      max: Math.ceil(Math.max(...curva('MOTOR').map((p) => p.y), ...curva('PROMEDIO_MOVIL').map((p) => p.y)) + 1)
    }
  });

  // Ejemplos: el producto con más unidades vendidas de cada uno de los dos tipos más comunes
  const tipos = [...r.porClase].sort((a, b) => b.productos - a.productos).slice(0, 2).map((c) => c.clase);
  for (const tipo of tipos) {
    const p = productos.filter((x) => x.clase === tipo).sort((a, b) => b.reales.reduce((s, v) => s + v, 0) - a.reales.reduce((s, v) => s + v, 0))[0];
    if (!p) continue;
    const datos = demanda.productos.find((x) => x.codigo === p.codigo)!;
    const desde = Math.max(0, inicio - 26);
    const real = datos.demanda.slice(desde).map((y, i) => ({ x: desde + i, y }));
    const pron = (m: Metodo) => p.pronosticos[m].map((f, k) => ({ x: inicio + k, y: f[0] }));
    const ticks = [desde, inicio - 13, inicio, inicio + 13, demanda.semanas.length - 1].filter((v) => v >= desde);
    salida[`grafica_ejemplo_${tipo.toLowerCase()}_${p.codigo}.svg`] = lineas({
      titulo: `Ejemplo (${NOMBRE_CLASE[tipo].toLowerCase()}): ${p.codigo} ${p.descripcion}`.slice(0, 90),
      descripcion: `Ventas semanales reales del producto ${p.codigo} y pronósticos a 1 semana del motor y del promedio móvil durante la prueba.`,
      nota: `${nota.split(' · ')[0]} · pronóstico a 1 semana, hecho cada semana con lo vendido hasta la anterior`,
      series: [
        { nombre: 'Venta real', color: COLOR.real, puntos: real },
        { nombre: 'Motor', color: COLOR.motor, puntos: pron('MOTOR') },
        { nombre: 'Promedio móvil', color: COLOR.base, puntos: pron('PROMEDIO_MOVIL'), discontinua: true }
      ],
      ejeX: { titulo: 'Semana (lunes)', formato: (v) => demanda.semanas[Math.round(v)]?.slice(0, 7) ?? '', marcas: ticks },
      ejeY: { titulo: 'Unidades por semana', formato: (v) => formatoEs(v, 0) },
      sombra: { desde: inicio - 0.5, hasta: demanda.semanas.length - 0.5, texto: 'Prueba' }
    });
  }
  return salida;
}

export function csvProductos(productos: ProductoEvaluado[]): string {
  const filas = ['codigo,descripcion,tipo_demanda,adi,cv2,semanas_historia,mae_motor,mae_promedio_movil,mape_motor,mape_promedio_movil,mase_motor,mase_promedio_movil,modelo_mas_elegido'];
  for (const p of productos) {
    const a = metricasProducto(p, 'MOTOR', null), b = metricasProducto(p, 'PROMEDIO_MOVIL', null);
    const cuenta = new Map<string, number>();
    for (const e of p.elegidos) cuenta.set(e, (cuenta.get(e) ?? 0) + 1);
    const masElegido = [...cuenta.entries()].sort((x, y) => y[1] - x[1])[0][0];
    const n = (v: number | null, d = 4) => (v === null ? '' : String(+v.toFixed(d)));
    filas.push([celda(p.codigo), celda(p.descripcion), p.clase, n(p.adi), n(p.cv2), p.semanasHistoria, n(a.mae), n(b.mae), n(a.mape, 2), n(b.mape, 2),
      n(a.mase), n(b.mase), masElegido].join(','));
  }
  return filas.join('\n') + '\n';
}

export function escribirResultados(dir: string, r: ResumenEvaluacion, productos: ProductoEvaluado[], demanda: DemandaSemanal, inicio: number): string[] {
  fs.mkdirSync(dir, { recursive: true });
  const archivos: Record<string, string> = {
    'evaluacion.txt': textoInforme(r),
    'resumen.json': JSON.stringify(r, null, 2) + '\n',
    'metricas_por_producto.csv': csvProductos(productos),
    ...graficas(r, productos, demanda, inicio)
  };
  for (const viejo of fs.readdirSync(dir)) if (/^grafica_.*\.svg$/.test(viejo) && !archivos[viejo]) fs.rmSync(path.join(dir, viejo));
  for (const [nombre, contenido] of Object.entries(archivos)) fs.writeFileSync(path.join(dir, nombre), contenido, 'utf8');
  return Object.keys(archivos);
}

function principal() {
  const args = process.argv.slice(2);
  const valor = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const muestra = valor('--muestra') ? Number(valor('--muestra')) : null;
  const dirDatos = valor('--datos') ?? path.join(AQUI, 'datos');
  const dirSalida = valor('--salida') ?? path.join(AQUI, 'resultados', muestra ? 'muestra' : '');
  const t0 = Date.now();
  const { demanda, preparacion } = leerDatos(dirDatos);
  // La muestra toma los primeros productos elegibles por código (siempre los mismos)
  const { inicio, elegibles, productos: todos } = evaluarProductos(demanda, SEMANAS_PRUEBA, avance, muestra);
  process.stdout.write('\n');
  const r = calcularResumen(demanda, preparacion, todos, inicio, elegibles, muestra, (Date.now() - t0) / 1000, new Date());
  const archivos = escribirResultados(dirSalida, r, todos, demanda, inicio);
  console.log(textoInforme(r));
  console.log('Archivos en ' + dirSalida + ':\n  ' + archivos.join('\n  '));
}

let ultimo = 0;
function avance(hechos: number, total: number) {
  const ahora = Date.now();
  if (hechos === total || ahora - ultimo > 1000) { ultimo = ahora; process.stdout.write(`\r  Productos evaluados: ${hechos} de ${total}`); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) principal();
