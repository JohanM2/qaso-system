// Primeros pasos para una empresa nueva o vacía. El avance se calcula con los datos reales (productos,
// movimientos y datos de la empresa); lo único que se guarda en el navegador es si la persona ya abrió el
// inventario y si ocultó la guía (localStorage, por usuario).
import type { Rol } from '../api/tipos';

export interface PasoInicial {
  id: 'empresa' | 'producto' | 'entrada' | 'inventario';
  titulo: string;
  detalle: string;
  ruta: string;
  boton: string;
  hecho: boolean;
}

export interface DatosPrimerosPasos {
  rol: Rol;
  /** Productos de la empresa, activos o no. */
  productos: number;
  /** Movimientos de la empresa, en todas las bodegas. */
  movimientos: number;
  /** La empresa ya tiene dirección o teléfono (solo lo revisa un administrador). */
  empresaCompleta: boolean;
  inventarioVisto: boolean;
}

/** Una empresa sin productos o sin movimientos todavía está empezando. */
export const empresaVacia = (productos: number, movimientos: number) => productos === 0 || movimientos === 0;

/** Pasos para el rol de la persona (CONSULTA no registra nada, así que no tiene pasos). */
export function pasosPara(d: DatosPrimerosPasos): PasoInicial[] {
  if (d.rol !== 'ADMIN' && d.rol !== 'BODEGA') return [];
  const pasos: PasoInicial[] = [];
  if (d.rol === 'ADMIN') {
    pasos.push({
      id: 'empresa', titulo: 'Complete los datos de su empresa',
      detalle: 'El NIT, la dirección y el teléfono salen en las órdenes de compra.',
      ruta: '/empresa', boton: 'Ir a Mi empresa', hecho: d.empresaCompleta
    });
  }
  pasos.push(
    {
      id: 'producto', titulo: 'Cree su primer producto',
      // El administrador puede traerlos todos de una vez desde Excel
      detalle: d.rol === 'ADMIN'
        ? 'Uno por uno, o todos de una vez desde Excel en «Importar productos», con lo que hay hoy de cada uno.'
        : 'Con su código, su nombre y el stock mínimo para que la aplicación le avise.',
      ruta: '/productos/nuevo', boton: 'Crear producto', hecho: d.productos > 0
    },
    {
      id: 'entrada', titulo: 'Registre la primera entrada',
      detalle: 'Diga cuánta mercancía tiene hoy de ese producto.',
      ruta: '/movimientos', boton: 'Registrar entrada', hecho: d.movimientos > 0
    },
    {
      id: 'inventario', titulo: 'Mire cómo quedó el inventario',
      detalle: 'Ahí verá el stock de cada producto y cuáles necesitan pedido.',
      ruta: '/inventario', boton: 'Ver inventario', hecho: d.inventarioVisto
    }
  );
  return pasos;
}

// ---------- Preferencias guardadas en el navegador ----------

export interface PreferenciasAyuda {
  /** «activo»: la guía se muestra en el Panel; «oculto»: la persona la cerró. Sin valor: todavía no se decidió. */
  primerosPasos?: 'activo' | 'oculto';
  inventarioVisto?: boolean;
}

const clave = (usuario: string) => 'qaso-ayuda:' + usuario;

export function leerPreferencias(usuario: string): PreferenciasAyuda {
  try {
    const v = JSON.parse(localStorage.getItem(clave(usuario)) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function guardarPreferencias(usuario: string, cambios: PreferenciasAyuda): PreferenciasAyuda {
  const nuevas = { ...leerPreferencias(usuario), ...cambios };
  try { localStorage.setItem(clave(usuario), JSON.stringify(nuevas)); } catch { /* navegador sin almacenamiento */ }
  return nuevas;
}
