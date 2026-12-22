// Bodega de trabajo: la que se elige en el menú y usan todas las pantallas.
// Puede ser una bodega o TODAS (toda la empresa). Se recuerda en este navegador para cada usuario;
// si el navegador no deja guardar, se usa la predeterminada.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useBodegas } from '../api/consultas';
import type { Bodega } from '../api/tipos';
import { useSesion } from '../sesion/Sesion';

export const TODAS = 'TODAS';

interface ValorBodega {
  /** Código de la bodega elegida o TODAS. */
  bodega: string;
  elegir(codigo: string): void;
  /** Todas las bodegas de la empresa (activas e inactivas). */
  bodegas: Bodega[];
  /** Nombre para mostrar: "Bodega principal" o "todas las bodegas". */
  nombre: string;
  /** Si el usuario puede registrar movimientos en la bodega elegida (no TODAS, activa y asignada). */
  puedeRegistrar: boolean;
  /** Bodegas activas donde el usuario puede registrar. */
  registrables: { codigo: string; nombre: string }[];
}

const Contexto = createContext<ValorBodega | null>(null);

const claveGuardado = (usuario: string) => 'qaso.bodega.' + usuario;
function leer(usuario: string): string | null {
  try { return localStorage.getItem(claveGuardado(usuario)); } catch { return null; }
}
function guardar(usuario: string, codigo: string): void {
  try { localStorage.setItem(claveGuardado(usuario), codigo); } catch { /* sin almacenamiento: no pasa nada */ }
}

export function ProveedorBodega({ children }: { children: ReactNode }) {
  const { sesion } = useSesion();
  const usuario = sesion?.usuario ?? '';
  const predeterminada = sesion?.bodegaPredeterminada ?? 'PRINCIPAL';
  const q = useBodegas(!!sesion);
  const bodegas = useMemo(() => q.data ?? [], [q.data]);
  const [bodega, setBodega] = useState<string>(() => (usuario && leer(usuario)) || predeterminada);

  // Al cambiar de usuario, se recupera su última elección
  useEffect(() => { setBodega((usuario && leer(usuario)) || predeterminada); }, [usuario, predeterminada]);

  // Si la bodega guardada ya no existe, se vuelve a la predeterminada
  useEffect(() => {
    if (q.data && bodega !== TODAS && !q.data.some((b) => b.codigo === bodega)) setBodega(predeterminada);
  }, [q.data, bodega, predeterminada]);

  const valor = useMemo<ValorBodega>(() => {
    const registrables = sesion?.bodegas ?? [];
    const actual = bodegas.find((b) => b.codigo === bodega);
    return {
      bodega,
      elegir(codigo) { setBodega(codigo); if (usuario) guardar(usuario, codigo); },
      bodegas,
      nombre: bodega === TODAS ? 'todas las bodegas' : actual?.nombre ?? bodega,
      puedeRegistrar: bodega !== TODAS && registrables.some((b) => b.codigo === bodega),
      registrables
    };
  }, [bodega, bodegas, sesion, usuario]);

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useBodega(): ValorBodega {
  const v = useContext(Contexto);
  if (!v) throw new Error('useBodega debe usarse dentro de ProveedorBodega');
  return v;
}

/** Selector de la bodega de trabajo (va en el menú). */
export function SelectorBodega() {
  const { bodega, elegir, bodegas } = useBodega();
  const visibles = bodegas.filter((b) => b.activo || b.codigo === bodega);
  return (
    <div className="selector-bodega">
      <label htmlFor="bodega-trabajo">Bodega de trabajo</label>
      <select id="bodega-trabajo" value={bodega} onChange={(e) => elegir(e.target.value)}>
        <option value={TODAS}>Todas las bodegas</option>
        {visibles.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}{b.activo ? '' : ' (inactiva)'}</option>)}
        {!visibles.some((b) => b.codigo === bodega) && bodega !== TODAS && <option value={bodega}>{bodega}</option>}
      </select>
    </div>
  );
}
