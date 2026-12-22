// «Pantallas y ayuda» del buscador general. Se busca en el navegador, sin ir al
// servidor: los títulos de las pantallas, una lista corta de frases de todos los días («registrar una venta», «pedir
// mercancía», «contar el inventario», «cambiar mi contraseña»), los pasos de «¿Cómo funciona?» y el glosario.
// Cada destino lleva a la pantalla correcta y, si hace falta, con algo ya elegido (por ejemplo, la salida en Movimientos).
import type { Rol } from '../api/tipos';
import { GLOSARIO, textoPlano, type TerminoGlosario } from '../ayuda/glosario';
import { GUIAS, pasosDe, type Guia, type PantallaGuia } from '../ayuda/guias';
import { normalizar } from './texto';

export interface Destino {
  /** Nombre de la pantalla, como en el menú. */
  titulo: string;
  /** Lo que se hace ahí, para mostrarlo debajo del título. */
  accion: string;
  /** A dónde lleva (puede traer algo ya elegido, como ?tipo=SALIDA). */
  ruta: string;
  roles?: Rol[];
  /** Frases y palabras de todos los días con las que alguien la busca. */
  frases: string[];
  /** Guía de «¿Cómo funciona?» de la pantalla: sus pasos también se buscan. */
  guia?: PantallaGuia;
}

const EDITAN: Rol[] = ['ADMIN', 'BODEGA'];
const ADMIN: Rol[] = ['ADMIN'];

/** Pantallas de los usuarios de una empresa, en el orden del menú. */
export const DESTINOS: Destino[] = [
  { titulo: 'Panel', accion: 'Ver cómo va el inventario: cifras, gráficas y alertas', ruta: '/', guia: 'panel',
    frases: ['inicio', 'resumen', 'indicadores', 'gráficas', 'cómo va el negocio', 'tablero'] },
  { titulo: 'Nuevo producto', accion: 'Crear un producto', ruta: '/productos/nuevo', roles: EDITAN, guia: 'nuevo-producto',
    frases: ['crear un producto', 'producto nuevo', 'agregar un producto', 'registrar un producto', 'artículo nuevo'] },
  { titulo: 'Importar productos', accion: 'Crear muchos productos desde Excel', ruta: '/productos/importar', roles: ADMIN, guia: 'importar-productos',
    frases: ['subir productos desde Excel', 'cargar productos', 'importar', 'plantilla de Excel', 'inventario inicial', 'muchos productos'] },
  { titulo: 'Movimientos', accion: 'Registrar una salida: una venta, un despacho o un consumo', ruta: '/movimientos?tipo=SALIDA', roles: EDITAN,
    frases: ['registrar una venta', 'vender', 'venta', 'ventas', 'vendí', 'despachar', 'despacho', 'sacar mercancía', 'salió mercancía',
      'consumo', 'gastar', 'salida', 'descontar'] },
  { titulo: 'Movimientos', accion: 'Registrar una entrada: la mercancía que llegó a la bodega', ruta: '/movimientos?tipo=INGRESO', roles: EDITAN, guia: 'movimientos',
    frases: ['registrar una entrada', 'entrada', 'ingreso', 'llegó mercancía', 'sumar al stock', 'meter mercancía'] },
  { titulo: 'Movimientos', accion: 'Registrar un daño, un vencimiento, una pérdida o un robo', ruta: '/movimientos?tipo=AJUSTE_NEGATIVO', roles: ADMIN,
    frases: ['ajuste', 'se dañó', 'dañado', 'daño', 'vencido', 'se venció', 'vencimiento', 'pérdida', 'se perdió', 'robo', 'se robaron', 'merma',
      'corregir el stock', 'falta mercancía'] },
  { titulo: 'Inventario', accion: 'Ver cuánto hay de cada producto', ruta: '/inventario', guia: 'inventario',
    frases: ['stock', 'existencias', 'cuánto hay', 'qué hay', 'ver el inventario', 'saldo', 'lista de productos'] },
  { titulo: 'Inventario', accion: 'Ver los productos que se están acabando', ruta: '/inventario?vista=alertas',
    frases: ['se está acabando', 'se acabó', 'agotado', 'sin stock', 'stock bajo', 'alertas', 'qué falta', 'por acabarse'] },
  { titulo: 'Reportes', accion: 'Ver o descargar los movimientos de unas fechas', ruta: '/reportes', guia: 'reportes',
    frases: ['reporte', 'informe', 'movimientos del mes', 'ventas del mes', 'historial de movimientos', 'descargar para Excel', 'imprimir un reporte'] },
  { titulo: 'Kardex', accion: 'Ver la historia de un producto con su valor', ruta: '/kardex', guia: 'kardex',
    frases: ['kardex', 'valor del inventario', 'cuánto vale', 'costo', 'contador', 'tarjeta de inventario'] },
  { titulo: 'Buscar', accion: 'Buscar un producto o escanear su código de barras', ruta: '/buscar', guia: 'buscar',
    frases: ['buscar un producto', 'escanear', 'código de barras', 'encontrar un producto', 'cámara'] },
  { titulo: 'Traslados', accion: 'Pasar mercancía de una bodega a otra', ruta: '/traslados', guia: 'traslados',
    frases: ['traslado', 'mover mercancía', 'pasar a otra bodega', 'enviar a otra bodega', 'transferencia', 'recibir un traslado'] },
  { titulo: 'Pedido sugerido', accion: 'Saber qué pedir y cuánto', ruta: '/pedido-sugerido', guia: 'pedido-sugerido',
    frases: ['qué pedir', 'qué comprar', 'cuánto pedir', 'reponer', 'pronóstico', 'predicción', 'sugerencia de compra'] },
  { titulo: 'Órdenes de compra', accion: 'Pedir mercancía a un proveedor', ruta: '/compras', guia: 'compras',
    frases: ['pedir mercancía', 'hacer un pedido', 'pedido al proveedor', 'orden de compra', 'comprar', 'compra', 'pedir', 'pedido'] },
  { titulo: 'Órdenes de compra', accion: 'Recibir lo que llegó de un pedido', ruta: '/compras?estado=ABIERTAS',
    frases: ['llegó el pedido', 'recibir un pedido', 'recibir mercancía', 'llegó mercancía del proveedor', 'recibir'] },
  { titulo: 'Recepciones', accion: 'Ver la mercancía que llegó o registrar una compra sin orden', ruta: '/recepciones', guia: 'recepciones',
    frases: ['recepción', 'mercancía recibida', 'factura del proveedor', 'compra sin orden', 'compra directa'] },
  { titulo: 'Proveedores', accion: 'Ver o agregar a quién le compra', ruta: '/proveedores', guia: 'proveedores',
    frases: ['proveedor', 'proveedor nuevo', 'agregar un proveedor', 'a quién le compro', 'NIT'] },
  { titulo: 'Conteo físico', accion: 'Contar la mercancía de una bodega', ruta: '/conteos', guia: 'conteos',
    frases: ['contar el inventario', 'conteo', 'inventario físico', 'contar', 'cuadrar el inventario'] },
  { titulo: 'Etiquetas', accion: 'Imprimir etiquetas con código de barras y QR', ruta: '/etiquetas', roles: EDITAN, guia: 'etiquetas',
    frases: ['imprimir etiquetas', 'etiqueta', 'código QR', 'rotular', 'stickers'] },
  { titulo: 'Bodegas', accion: 'Crear o cambiar las bodegas', ruta: '/bodegas', roles: ADMIN, guia: 'bodegas',
    frases: ['bodega nueva', 'crear una bodega', 'local', 'sede', 'punto de venta', 'almacén'] },
  { titulo: 'Usuarios', accion: 'Crear cuentas, cambiar roles o poner una contraseña nueva', ruta: '/usuarios', roles: ADMIN, guia: 'usuarios',
    frases: ['crear un usuario', 'usuario nuevo', 'agregar un empleado', 'empleado', 'permisos', 'rol', 'olvidó su contraseña'] },
  { titulo: 'Mi empresa', accion: 'Cambiar los datos de la empresa', ruta: '/empresa', roles: ADMIN, guia: 'empresa',
    frases: ['datos de la empresa', 'NIT de la empresa', 'dirección', 'teléfono', 'nivel de servicio'] },
  { titulo: 'Auditoría', accion: 'Ver quién hizo qué y cuándo', ruta: '/auditoria', roles: ADMIN, guia: 'auditoria',
    frases: ['quién hizo', 'historial de cambios', 'auditoría', 'registro de actividad'] },
  { titulo: 'Configuración', accion: 'Revisar los datos o descargar una copia', ruta: '/configuracion', roles: ADMIN, guia: 'configuracion',
    frases: ['revisar los datos', 'descargar los datos', 'copia de los datos', 'respaldo'] },
  { titulo: 'Mi cuenta', accion: 'Cambiar su contraseña o activar los dos pasos', ruta: '/cuenta', guia: 'cuenta',
    frases: ['cambiar mi contraseña', 'contraseña', 'clave', 'dos pasos', 'seguridad de mi cuenta', 'Google Authenticator'] },
  { titulo: 'Ayuda', accion: 'Qué significa cada palabra y cómo se usa cada pantalla', ruta: '/ayuda',
    frases: ['ayuda', 'glosario', 'qué significa', 'cómo se usa', 'primeros pasos', 'no entiendo'] }
];

/** Pantallas del operador de la plataforma (no tiene Ayuda ni datos de negocio). */
export const DESTINOS_PLATAFORMA: Destino[] = [
  { titulo: 'Empresas', accion: 'Crear, cambiar o desactivar empresas', ruta: '/',
    frases: ['empresas', 'crear una empresa', 'empresa nueva', 'desactivar una empresa', 'clientes'] },
  { titulo: 'Auditoría', accion: 'Ver quién hizo qué y cuándo', ruta: '/auditoria',
    frases: ['quién hizo', 'historial de cambios', 'auditoría', 'registro de actividad'] },
  { titulo: 'Respaldos', accion: 'Hacer o descargar una copia de seguridad', ruta: '/respaldos',
    frases: ['respaldo', 'copia de seguridad', 'backup', 'restaurar'] },
  { titulo: 'Mi cuenta', accion: 'Cambiar su contraseña o los dos pasos', ruta: '/cuenta',
    frases: ['cambiar mi contraseña', 'contraseña', 'clave', 'dos pasos', 'seguridad de mi cuenta'] }
];

/** Palabras que no ayudan a encontrar la pantalla («¿dónde puedo registrar una venta?» → registrar, venta). */
const VACIAS = new Set(['a', 'al', 'como', 'con', 'cual', 'cuando', 'de', 'del', 'donde', 'el', 'en', 'es', 'esta', 'este', 'esto', 'hacer',
  'hago', 'la', 'las', 'le', 'lo', 'los', 'me', 'mi', 'mis', 'o', 'para', 'por', 'puedo', 'que', 'quiero', 'se', 'su', 'sus', 'u', 'un',
  'una', 'uno', 'unos', 'unas', 'y', 'ver', 'necesito', 'tengo', 'debo', 'algo']);

/** Palabras que cuentan para buscar: sin tildes, sin signos y sin las palabras vacías. */
export function palabrasClave(texto: string): string[] {
  const todas = normalizar(texto).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return [...new Set(todas.filter((p) => !VACIAS.has(p)))].slice(0, 8);
}

/** Distancia de edición (Damerau-Levenshtein, OSA), con tope: más allá del tope devuelve tope + 1. */
export function distancia(a: string, b: string, tope = 1): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > tope) return tope + 1;
  let dosAtras = new Array<number>(b.length + 1).fill(0);
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  let actual = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    actual[0] = i;
    let minimo = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(anterior[j] + 1, actual[j - 1] + 1, anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, dosAtras[j - 2] + 1);
      actual[j] = v;
      minimo = Math.min(minimo, v);
    }
    if (minimo > tope) return tope + 1;
    [dosAtras, anterior, actual] = [anterior, actual, dosAtras];
  }
  return anterior[b.length];
}

/**
 * ¿La palabra escrita «q» corresponde a la palabra «t» del texto? Sí si «t» empieza por «q» (desde 2 letras), si
 * comparten casi todo el comienzo (la raíz: «registro» y «registrar», «contar» y «conteo»; no «contraseña» y
 * «contar») o si difieren en una sola letra en palabras de 5 letras o más («despacho» escrito «despaho»).
 */
export function coincide(q: string, t: string): boolean {
  if (q === t) return true;
  if (q.length >= 2 && t.startsWith(q)) return true;
  let comun = 0;
  while (comun < q.length && comun < t.length && q[comun] === t[comun]) comun++;
  if (comun >= Math.max(4, Math.max(q.length, t.length) - 3)) return true;
  return q.length >= 5 && t.length >= 5 && distancia(q, t) <= 1;
}

/** Cuánto vale encontrar una palabra en cada parte del destino. */
const PESO = { titulo: 4, frase: 3, accion: 2, guia: 1 } as const;

interface Indexado { destino: Destino; partes: { peso: number; palabras: string[] }[] }

const palabrasDe = (t: string) => normalizar(textoPlano(t)).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);

function indexar(d: Destino, rol: Rol): Indexado {
  const guia = d.guia ? (GUIAS as Record<PantallaGuia, Guia>)[d.guia] : undefined;
  return {
    destino: d,
    partes: [
      { peso: PESO.titulo, palabras: palabrasDe(d.titulo) },
      ...d.frases.map((f) => ({ peso: PESO.frase, palabras: palabrasDe(f) })),
      { peso: PESO.accion, palabras: palabrasDe(d.accion) },
      ...(guia ? pasosDe(guia, rol).map((p) => ({ peso: PESO.guia, palabras: palabrasDe(p) })) : [])
    ]
  };
}

export interface PantallaEncontrada { destino: Destino; puntaje: number }

/** Máximo de pantallas que se muestran. */
export const MAX_PANTALLAS = 4;

/**
 * Pantallas que puede abrir el rol y que corresponden a lo escrito, las más probables primero. Primero las que tienen
 * todas las palabras; si ninguna las tiene todas, las que tienen la mayoría (al menos la mitad).
 */
export function buscarPantallas(texto: string, rol: Rol): PantallaEncontrada[] {
  const q = palabrasClave(texto);
  if (q.length === 0) return [];
  const destinos = (rol === 'PLATAFORMA' ? DESTINOS_PLATAFORMA : DESTINOS).filter((d) => !d.roles || d.roles.includes(rol));
  const resultados = destinos.map((d) => {
    const ix = indexar(d, rol);
    let encontradas = 0, puntaje = 0;
    for (const p of q) {
      let mejor = 0;
      for (const parte of ix.partes) if (parte.peso > mejor && parte.palabras.some((t) => coincide(p, t))) mejor = parte.peso;
      if (mejor > 0) { encontradas++; puntaje += mejor; }
    }
    // Una frase completa vale más que palabras sueltas en distintas partes, y una frase igual a lo escrito, más todavía
    // («contraseña» → Mi cuenta, antes que «olvidó su contraseña» → Usuarios)
    const frases = ix.partes.filter((parte) => parte.peso === PESO.frase && q.every((p) => parte.palabras.some((t) => coincide(p, t))));
    const igual = frases.some((parte) => parte.palabras.filter((t) => !VACIAS.has(t)).length === q.length);
    return { destino: d, encontradas, puntaje: puntaje + (frases.length > 0 ? 2 * q.length : 0) + (igual ? 3 : 0) };
  });
  const todas = resultados.filter((r) => r.encontradas === q.length);
  const elegidas = todas.length > 0 ? todas : resultados.filter((r) => r.encontradas > 0 && r.encontradas * 2 >= q.length);
  return elegidas
    .sort((a, b) => b.encontradas - a.encontradas || b.puntaje - a.puntaje)
    .slice(0, MAX_PANTALLAS)
    .map(({ destino, puntaje }) => ({ destino, puntaje }));
}

/** Máximo de términos del glosario que se muestran. */
export const MAX_TERMINOS = 3;

/**
 * Términos del glosario cuyo nombre o sinónimos tienen todas las palabras escritas («venta» → Salida, «oc» → Orden
 * de compra). La definición no cuenta aquí: daría demasiados resultados. El operador de la plataforma no tiene glosario.
 */
export function buscarTerminos(texto: string, rol: Rol): TerminoGlosario[] {
  if (rol === 'PLATAFORMA') return [];
  const q = palabrasClave(texto);
  if (q.length === 0) return [];
  const puntuados = GLOSARIO.map((t) => {
    const nombre = palabrasDe(t.termino), otros = (t.sinonimos ?? []).flatMap(palabrasDe);
    let puntaje = 0;
    for (const p of q) {
      if (nombre.some((x) => coincide(p, x))) puntaje += 2;
      else if (otros.some((x) => coincide(p, x))) puntaje += 1;
      else return { t, puntaje: 0 };
    }
    return { t, puntaje: puntaje + (normalizar(t.termino) === q.join(' ') ? 5 : 0) };
  });
  return puntuados.filter((x) => x.puntaje > 0).sort((a, b) => b.puntaje - a.puntaje).slice(0, MAX_TERMINOS).map((x) => x.t);
}
