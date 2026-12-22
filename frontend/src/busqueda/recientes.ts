export const MAX_RECIENTES = 8;

export interface ProductoReciente { codigo: string; nombre: string; unidad: string; grupo: string }

const clave = (usuario: string) => 'qaso.recientes.' + usuario;

const esReciente = (x: unknown): x is ProductoReciente => {
  const r = x as Record<string, unknown> | null;
  return !!r && typeof r === 'object' && ['codigo', 'nombre', 'unidad', 'grupo'].every((k) => typeof r[k] === 'string');
};

export function leerRecientes(usuario: string): ProductoReciente[] {
  if (!usuario) return [];
  try {
    const v: unknown = JSON.parse(localStorage.getItem(clave(usuario)) ?? '[]');
    // Solo los cuatro datos: nunca un stock guardado (el conteo es a ciegas)
    return Array.isArray(v) ? v.filter(esReciente).slice(0, MAX_RECIENTES).map((r) => ({ codigo: r.codigo, nombre: r.nombre, unidad: r.unidad, grupo: r.grupo })) : [];
  } catch {
    return [];
  }
}

/** Pone el producto de primero (sin repetirlo) y deja solo los 8 más recientes. */
export function guardarReciente(usuario: string, p: ProductoReciente): ProductoReciente[] {
  const nuevo = { codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, grupo: p.grupo };
  const lista = [nuevo, ...leerRecientes(usuario).filter((r) => r.codigo !== p.codigo)].slice(0, MAX_RECIENTES);
  if (usuario) {
    try { localStorage.setItem(clave(usuario), JSON.stringify(lista)); } catch { /* sin almacenamiento: no pasa nada */ }
  }
  return lista;
}
