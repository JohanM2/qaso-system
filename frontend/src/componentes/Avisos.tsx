// Avisos breves ("Producto actualizado correctamente.") que desaparecen solos.
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import type { TipoMensaje } from './Mensaje';

interface Aviso { id: number; texto: string; tipo: TipoMensaje }
const Contexto = createContext<(texto: string, tipo?: TipoMensaje) => void>(() => {});

export function ProveedorAvisos({ children }: { children: ReactNode }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const siguiente = useRef(1);

  const avisar = useCallback((texto: string, tipo: TipoMensaje = 'exito') => {
    const id = siguiente.current++;
    setAvisos((a) => [...a.slice(-2), { id, texto, tipo }]);
    setTimeout(() => setAvisos((a) => a.filter((x) => x.id !== id)), tipo === 'error' ? 7000 : 4500);
  }, []);

  return (
    <Contexto.Provider value={avisar}>
      {children}
      <div className="avisos" aria-live="polite">
        {avisos.map((a) => (
          <div key={a.id} className={`aviso mensaje-${a.tipo}`} role={a.tipo === 'error' ? 'alert' : 'status'}>{a.texto}</div>
        ))}
      </div>
    </Contexto.Provider>
  );
}

export const useAvisos = () => useContext(Contexto);
