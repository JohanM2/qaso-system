// Piezas compartidas de las compras: etiqueta de estado, selector de proveedor y
// el editor de productos con cantidad y costo (lo usan la orden de compra y la compra directa).
import { useProveedores } from '../api/consultas';
import type { EstadoOrden } from '../api/tipos';
import { SelectorBusqueda, type OpcionLista } from '../componentes/SelectorBusqueda';
import { SelectorProducto } from '../componentes/SelectorProducto';
import { BotonEscanear } from '../escaner/BotonEscanear';
import { sumarLectura } from '../escaner/codigos';
import { Campo } from '../componentes/Pagina';
import { CLASE_ESTADO_ORDEN, ESTADOS_ORDEN, fmtPesos, valorLineas } from '../util/formato';

export function EtiquetaOrden({ estado }: { estado: EstadoOrden }) {
  return <span className={'etiqueta-estado ' + CLASE_ESTADO_ORDEN[estado]}>{ESTADOS_ORDEN[estado]}</span>;
}

/**
 * Proveedores activos para elegir. Si el actual quedó inactivo, se muestra igual para no perderlo.
 * Con más de 20 proveedores se elige escribiendo parte del nombre o del NIT.
 */
export function SelectorProveedor({ id, valor, alCambiar, actual }: { id: string; valor: string; alCambiar(v: string): void; actual?: { id: number; nombre: string } }) {
  const q = useProveedores({ activos: 'true' });
  const lista = q.data ?? [];
  const opciones: OpcionLista[] = [
    ...(actual && !lista.some((p) => p.id === actual.id) ? [{ valor: String(actual.id), texto: actual.nombre, inactiva: true }] : []),
    ...lista.map((p) => ({ valor: String(p.id), texto: p.nombre, detalle: p.nit ? `NIT ${p.nit}` : undefined }))
  ];
  return (
    <SelectorBusqueda id={id} valor={valor} alCambiar={alCambiar} opciones={opciones} obligatorio nombrePlural="proveedores" cargando={q.isPending}
      textoVacio={lista.length ? 'Elija el proveedor' : 'No hay proveedores activos'} />
  );
}

export interface LineaCompra { clave: number; codigo: string; cantidad: string; costo: string }
let siguienteClave = 1;
export const lineaCompraNueva = (datos: Partial<LineaCompra> = {}): LineaCompra => ({ clave: siguienteClave++, codigo: '', cantidad: '', costo: '', ...datos });

/** Valor de un campo numérico (el navegador ya lo entrega con punto decimal); vacío = NaN. */
export function leerNumeroCampo(t: string): number {
  const s = t.trim();
  return s ? Number(s) : NaN;
}

/** Líneas con algo escrito, listas para enviar (sin validar). */
export const lineasLlenas = (ls: LineaCompra[]) => ls.filter((l) => l.codigo.trim() || l.cantidad.trim() || l.costo.trim());

/** Revisa en el navegador lo mismo que el servidor, para avisar antes de enviar. Devuelve el error o ''. */
export function revisarLineas(ls: LineaCompra[], costoObligatorio: boolean): string {
  const llenas = lineasLlenas(ls);
  if (llenas.length === 0) return 'Agregue al menos un producto.';
  const vistos = new Set<string>();
  for (const l of llenas) {
    const codigo = l.codigo.trim().toUpperCase();
    if (!codigo) return 'A una línea le falta el producto. Elíjalo o quite esa línea.';
    if (vistos.has(codigo)) return `El producto ${codigo} está dos veces. Déjelo una sola vez con la cantidad total.`;
    vistos.add(codigo);
    if (!(leerNumeroCampo(l.cantidad) > 0)) return `Escriba una cantidad mayor que 0 para ${codigo}.`;
    const costo = leerNumeroCampo(l.costo);
    if ((costoObligatorio || l.costo.trim()) && !(costo >= 0)) return `Escriba el costo de cada unidad de ${codigo} (0 o más).`;
  }
  return '';
}

export const aEnviar = (ls: LineaCompra[]) => lineasLlenas(ls).map((l) => ({
  codigo: l.codigo.trim().toUpperCase(),
  cantidad: leerNumeroCampo(l.cantidad),
  ...(l.costo.trim() ? { costo: leerNumeroCampo(l.costo) } : {})
}));

/** Lista editable de productos con cantidad, costo unitario y subtotal; muestra el valor total. Con «bodega», el stock ahí. */
export function EditorLineas({ lineas, alCambiar, prefijo, textoCantidad, bodega }: {
  lineas: LineaCompra[]; alCambiar(ls: LineaCompra[]): void; prefijo: string; textoCantidad: string; bodega?: string;
}) {
  const cambiar = (clave: number, cambio: Partial<LineaCompra>) => alCambiar(lineas.map((l) => (l.clave === clave ? { ...l, ...cambio } : l)));
  const valores = lineas.map((l) => ({ cantidad: leerNumeroCampo(l.cantidad), costo: leerNumeroCampo(l.costo) }));
  return (
    <>
      <ol className="lineas-traslado lineas-compra">
        {lineas.map((l, i) => {
          const v = valores[i];
          const subtotal = Number.isFinite(v.cantidad * v.costo) ? v.cantidad * v.costo : null;
          return (
            <li key={l.clave} className="linea-traslado linea-compra" data-linea={i + 1}>
              <Campo etiqueta={`Producto ${i + 1}`} id={`${prefijo}-codigo-${l.clave}`}>
                <SelectorProducto id={`${prefijo}-codigo-${l.clave}`} valor={l.codigo} alCambiar={(x) => cambiar(l.clave, { codigo: x })} bodega={bodega || undefined} />
              </Campo>
              <Campo etiqueta={`${textoCantidad} ${i + 1}`} id={`${prefijo}-cant-${l.clave}`}>
                <input id={`${prefijo}-cant-${l.clave}`} type="number" min="0.01" step="0.01" inputMode="decimal" value={l.cantidad}
                  onChange={(e) => cambiar(l.clave, { cantidad: e.target.value })} required />
              </Campo>
              <Campo etiqueta={`Costo unitario ${i + 1}`} id={`${prefijo}-costo-${l.clave}`} ayuda={subtotal !== null ? `Subtotal: ${fmtPesos(subtotal)}` : undefined}>
                <input id={`${prefijo}-costo-${l.clave}`} type="number" min="0" step="0.01" inputMode="decimal" value={l.costo}
                  onChange={(e) => cambiar(l.clave, { costo: e.target.value })} required aria-describedby={subtotal !== null ? `${prefijo}-costo-${l.clave}-ayuda` : undefined} />
              </Campo>
              <button type="button" className="boton boton-texto boton-chico" aria-label={`Quitar el producto ${i + 1}`}
                onClick={() => alCambiar(lineas.length > 1 ? lineas.filter((x) => x.clave !== l.clave) : [lineaCompraNueva()])}>Quitar</button>
            </li>
          );
        })}
      </ol>
      <div className="acciones acciones-total">
        <span className="acciones-grupo">
          <button type="button" className="boton boton-secundario boton-chico" onClick={() => alCambiar([...lineas, lineaCompraNueva()])} disabled={lineas.length >= 100}>+ Agregar producto</button>
          {/* Cada lectura agrega el producto o le suma 1 */}
          <BotonEscanear continuo texto="Escanear productos" titulo="Escanear productos" ayuda="Cada lectura agrega el producto o le suma 1 a su cantidad."
            alProducto={(p) => { const r = sumarLectura(lineas, p.codigo, lineaCompraNueva); alCambiar(r.lineas); return `${p.nombre} · ${r.mensaje}`; }} />
        </span>
        <p className="total-compra" aria-live="polite">Valor total: <strong>{fmtPesos(valorLineas(valores.filter((v) => Number.isFinite(v.cantidad) && Number.isFinite(v.costo))))}</strong></p>
      </div>
    </>
  );
}
