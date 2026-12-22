import type { Estado } from '../api/tipos';
import { claseEstado } from '../util/formato';

/** El estado del producto como una etiqueta de estantería: franja de color y texto. */
export function EtiquetaEstado({ estado }: { estado: Estado }) {
  return <span className={'etiqueta-estado ' + claseEstado[estado]}>{estado}</span>;
}
