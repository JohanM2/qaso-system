import { createContext, lazy, Suspense, useCallback, useContext, useState, type ReactNode } from 'react';
import type { ProductoStock } from '../api/tipos';
import { useSesion } from '../sesion/Sesion';
import { useBodega } from '../bodega/BodegaActual';
import { AjusteConteo, ConfirmarEstado, EditarProducto, MovimientoRapido } from './Formularios';

// La ficha trae la biblioteca de gráficas: se descarga solo cuando alguien abre una ficha
const FichaProducto = lazy(() => import('./FichaProducto').then((m) => ({ default: m.FichaProducto })));

export type Accion = 'ver' | 'entrada' | 'salida' | 'ajustar' | 'editar' | 'inactivar' | 'reactivar';
type Abierto = { accion: Accion; producto: ProductoStock } | null;

const Contexto = createContext<(accion: Accion, producto: ProductoStock) => void>(() => {});

export function AccionesProductoProveedor({ children }: { children: ReactNode }) {
  const [abierto, setAbierto] = useState<Abierto>(null);
  const cerrar = () => setAbierto(null);
  // Estable entre renders: la ruta del QR (/productos/:codigo) la usa en un efecto
  const abrir = useCallback((accion: Accion, producto: ProductoStock) => setAbierto({ accion, producto }), []);

  let ventana: ReactNode = null;
  if (abierto) {
    const p = abierto.producto;
    switch (abierto.accion) {
      case 'ver': ventana = <FichaProducto codigo={p.codigo} alCerrar={cerrar} />; break;
      case 'entrada': ventana = <MovimientoRapido producto={p} tipo="INGRESO" alCerrar={cerrar} />; break;
      case 'salida': ventana = <MovimientoRapido producto={p} tipo="SALIDA" alCerrar={cerrar} />; break;
      case 'ajustar': ventana = <AjusteConteo producto={p} alCerrar={cerrar} />; break;
      case 'editar': ventana = <EditarProducto producto={p} alCerrar={cerrar} />; break;
      case 'inactivar': ventana = <ConfirmarEstado producto={p} activar={false} alCerrar={cerrar} />; break;
      case 'reactivar': ventana = <ConfirmarEstado producto={p} activar alCerrar={cerrar} />; break;
    }
  }
  return (
    <Contexto.Provider value={abrir}>
      {children}
      <Suspense fallback={null}>{ventana}</Suspense>
    </Contexto.Provider>
  );
}

export const useAbrirAccion = () => useContext(Contexto);

/** Botones de la columna Acciones, según el rol y el estado del producto. */
export function BotonesProducto({ producto, conVer = true }: { producto: ProductoStock; conVer?: boolean }) {
  const { sesion } = useSesion();
  const { puedeRegistrar } = useBodega();
  const abrir = useAbrirAccion();
  const esAdmin = sesion?.rol === 'ADMIN';
  // Entradas, salidas y ajustes van a la bodega de trabajo: solo si el usuario puede registrar en ella
  const mueve = (esAdmin || sesion?.rol === 'BODEGA') && puedeRegistrar;
  const activo = producto.activo !== false;
  const b = (accion: Accion, texto: string, clase: string, ayuda: string) => (
    <button type="button" className={'boton boton-chico ' + clase} onClick={() => abrir(accion, producto)} title={ayuda}>{texto}</button>
  );
  return (
    <div className="acciones-fila">
      {conVer && b('ver', 'Ver', 'boton-secundario', 'Ver ficha del producto')}
      {mueve && activo && b('entrada', '+ Entrada', 'boton-entrada', 'Registrar mercancía que llegó')}
      {mueve && activo && b('salida', '− Salida', 'boton-salida', 'Registrar mercancía que salió')}
      {esAdmin && mueve && activo && b('ajustar', 'Ajustar', 'boton-secundario', 'Corregir el stock con lo que de verdad hay')}
      {esAdmin && b('editar', 'Editar', 'boton-secundario', 'Editar datos del producto')}
      {esAdmin && (activo
        ? b('inactivar', 'Desactivar', 'boton-texto', 'Desactivar sin borrar su historia')
        : b('reactivar', 'Reactivar', 'boton-entrada', 'Volver a activar el producto'))}
    </div>
  );
}
