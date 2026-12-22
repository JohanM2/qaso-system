// Limpieza de Online Retail II y paso a demanda semanal por producto.
//
// Cada regla se aplica en orden y cuenta cuántas líneas quitó, para que el informe muestre exactamente
// qué se hizo con los datos (y otra persona pueda repetirlo):
//  1. Solape entre hojas: la hoja «Year 2010-2011» repite las ventas del 1 al 9 de diciembre de 2010, que ya
//     están en la hoja «Year 2009-2010» (se comprobó: las 22.523 filas son idénticas).
//  2. Filas repetidas exactas (misma factura, producto, descripción, cantidad, hora, precio y cliente).
//  3. Ventas anuladas: cada línea de una factura de anulación (empieza por C) se empareja con la venta que anula
//     (mismo cliente, producto y cantidad; la más reciente anterior) y esa venta se quita. Así un pedido grande
//     que se anuló el mismo día no queda como si se hubiera vendido.
//  4. Facturas de anulación (C) y de ajuste contable de deudas (A): no son ventas.
//  5. Códigos que no son productos: el catálogo usa 5 dígitos y, a veces, una o dos letras (85123A); lo demás son
//     portes (POST, DOT), comisiones, cargos bancarios, ajustes manuales (M), vales de regalo o pruebas.
//  6. Cantidad menor o igual a 0 en una factura normal (ajustes de existencias: daños, pérdidas, etc.).
//  7. Precio menor o igual a 0 (regalos y ajustes, no son ventas).
//  8. Ventas fuera de las semanas completas (la primera y la última semana del conjunto están incompletas).
// Las semanas en que la tienda no vendió nada (cierres de fin de año) se quitan de la serie: no son semanas
// sin demanda sino semanas sin atención.

export const HOJA_2 = 'Year 2010-2011';
/** Primer día que ya no se repite en la segunda hoja. */
export const FIN_SOLAPE = '2010-12-10';
/** Semanas completas del conjunto: del lunes 7 de diciembre de 2009 a la semana del lunes 28 de noviembre de 2011. */
export const PRIMERA_SEMANA = '2009-12-07';
export const ULTIMA_SEMANA = '2011-11-28';

export interface Linea {
  hoja: string;
  factura: string;
  codigo: string;
  descripcion: string;
  cantidad: number;
  /** "AAAA-MM-DD HH:mm:ss" */
  fecha: string;
  precio: number;
  cliente: number | null;
  pais: string;
}

export interface Regla {
  clave: string;
  descripcion: string;
  lineas: number;
}

const DIA_MS = 86_400_000;
const aMs = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const aIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Lunes de la semana de una fecha (las semanas van de lunes a domingo). */
export function inicioSemana(fecha: string): string {
  const ms = aMs(fecha);
  const diaSemana = (new Date(ms).getUTCDay() + 6) % 7; // lunes = 0
  return aIso(ms - diaSemana * DIA_MS);
}

/** Lista de lunes desde «desde» hasta «hasta» (incluidos). */
export function semanasEntre(desde: string, hasta: string): string[] {
  const r: string[] = [];
  for (let ms = aMs(desde); ms <= aMs(hasta); ms += 7 * DIA_MS) r.push(aIso(ms));
  return r;
}

export const normalizarCodigo = (c: string) => c.trim().toUpperCase();
export const esCodigoProducto = (c: string) => /^\d{5}[A-Z]{0,2}$/.test(c);

const porFecha = (a: Linea, b: Linea) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0);

export interface ResultadoLimpieza {
  validas: Linea[];
  reglas: Regla[];
  /** Códigos quitados por la regla 5, con cuántas líneas tenía cada uno (de mayor a menor). */
  codigosExcluidos: { codigo: string; descripcion: string; lineas: number }[];
  /** Líneas de anulación que no tenían una venta igual anterior (devoluciones parciales, por ejemplo). */
  anulacionesSinPareja: number;
}

export function limpiar(entrada: readonly Linea[]): ResultadoLimpieza {
  const reglas: Regla[] = [];
  let lineas: Linea[] = entrada.map((l) => ({ ...l, codigo: normalizarCodigo(l.codigo), factura: l.factura.trim().toUpperCase() }));
  const aplicar = (clave: string, descripcion: string, quitar: (l: Linea) => boolean) => {
    const antes = lineas.length;
    lineas = lineas.filter((l) => !quitar(l));
    reglas.push({ clave, descripcion, lineas: antes - lineas.length });
  };

  aplicar('solape', 'Copias del 1 al 9 de diciembre de 2010 repetidas en la segunda hoja', (l) => l.hoja === HOJA_2 && l.fecha < FIN_SOLAPE);

  const vistas = new Set<string>();
  aplicar('repetidas', 'Filas repetidas exactas', (l) => {
    const k = [l.factura, l.codigo, l.descripcion, l.cantidad, l.fecha, l.precio, l.cliente].join('|');
    if (vistas.has(k)) return true;
    vistas.add(k);
    return false;
  });

  const esAnulacion = (l: Linea) => l.factura.startsWith('C');
  const esAjusteContable = (l: Linea) => l.factura.startsWith('A');

  // Ventas candidatas a ser anuladas, agrupadas por cliente, producto y cantidad, de la más antigua a la más reciente
  const ventas = new Map<string, Linea[]>();
  for (const l of lineas) {
    if (esAnulacion(l) || esAjusteContable(l) || l.cantidad <= 0 || l.cliente === null) continue;
    const k = l.cliente + '|' + l.codigo + '|' + l.cantidad;
    const lista = ventas.get(k);
    if (lista) lista.push(l); else ventas.set(k, [l]);
  }
  for (const lista of ventas.values()) lista.sort(porFecha);
  const anuladas = new Set<Linea>();
  let sinPareja = 0;
  for (const a of lineas.filter((l) => esAnulacion(l) && l.cantidad < 0).sort(porFecha)) {
    const lista = a.cliente === null ? undefined : ventas.get(a.cliente + '|' + a.codigo + '|' + -a.cantidad);
    let elegida: Linea | undefined;
    if (lista) {
      for (let k = lista.length - 1; k >= 0; k--) {
        if (!anuladas.has(lista[k]) && lista[k].fecha <= a.fecha) { elegida = lista[k]; break; }
      }
    }
    if (elegida) anuladas.add(elegida); else sinPareja++;
  }
  aplicar('ventas_anuladas', 'Ventas que después se anularon (emparejadas con su anulación)', (l) => anuladas.has(l));
  aplicar('anulaciones', 'Facturas de anulación (C) y de ajuste contable (A)', (l) => esAnulacion(l) || esAjusteContable(l));

  const excluidos = new Map<string, { codigo: string; descripcion: string; lineas: number }>();
  aplicar('codigos', 'Códigos que no son productos (portes, comisiones, ajustes, vales, pruebas)', (l) => {
    if (esCodigoProducto(l.codigo)) return false;
    const x = excluidos.get(l.codigo);
    if (x) x.lineas++; else excluidos.set(l.codigo, { codigo: l.codigo, descripcion: l.descripcion, lineas: 1 });
    return true;
  });
  aplicar('cantidad', 'Cantidad menor o igual a 0 (ajustes de existencias)', (l) => !(l.cantidad > 0));
  aplicar('precio', 'Precio menor o igual a 0 (regalos y ajustes)', (l) => !(l.precio > 0));
  const ultimoDia = aIso(aMs(ULTIMA_SEMANA) + 6 * DIA_MS);
  aplicar('fuera', 'Ventas fuera de las semanas completas (primera y última semana incompletas)', (l) => {
    const dia = l.fecha.slice(0, 10);
    return dia < PRIMERA_SEMANA || dia > ultimoDia;
  });

  return {
    validas: lineas,
    reglas,
    codigosExcluidos: [...excluidos.values()].sort((a, b) => b.lineas - a.lineas || (a.codigo < b.codigo ? -1 : 1)),
    anulacionesSinPareja: sinPareja
  };
}

export interface ProductoDatos {
  codigo: string;
  /** La descripción más usada del producto. */
  descripcion: string;
  /** Mediana del precio de venta (libras esterlinas). */
  precio: number;
  /** Unidades vendidas en cada semana abierta (mismo orden que «semanas»). */
  demanda: number[];
}

export interface DemandaSemanal {
  /** Lunes de cada semana en que la tienda vendió algo. */
  semanas: string[];
  /** Semanas sin ninguna venta en toda la tienda (cierres), que no se incluyen en las series. */
  cerradas: string[];
  productos: ProductoDatos[];
}

function mediana(xs: number[]): number {
  const o = [...xs].sort((a, b) => a - b);
  const m = Math.floor(o.length / 2);
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
}

/** Suma las líneas válidas por producto y semana. */
export function demandaSemanal(validas: readonly Linea[]): DemandaSemanal {
  const todas = semanasEntre(PRIMERA_SEMANA, ULTIMA_SEMANA);
  const conVentas = new Set(validas.map((l) => inicioSemana(l.fecha.slice(0, 10))));
  const semanas = todas.filter((s) => conVentas.has(s));
  const cerradas = todas.filter((s) => !conVentas.has(s));
  const indice = new Map(semanas.map((s, i) => [s, i]));
  const porCodigo = new Map<string, { demanda: number[]; precios: number[]; descripciones: Map<string, number> }>();
  for (const l of validas) {
    let p = porCodigo.get(l.codigo);
    if (!p) { p = { demanda: new Array(semanas.length).fill(0), precios: [], descripciones: new Map() }; porCodigo.set(l.codigo, p); }
    p.demanda[indice.get(inicioSemana(l.fecha.slice(0, 10)))!] += l.cantidad;
    p.precios.push(l.precio);
    const d = l.descripcion.trim();
    if (d) p.descripciones.set(d, (p.descripciones.get(d) ?? 0) + 1);
  }
  const productos = [...porCodigo.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([codigo, p]) => ({
    codigo,
    descripcion: [...p.descripciones.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? '',
    precio: mediana(p.precios),
    demanda: p.demanda
  }));
  return { semanas, cerradas, productos };
}
