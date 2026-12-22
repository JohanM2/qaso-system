// Ventana emergente accesible: atrapa el foco, se cierra con Escape o al hacer clic fuera,
// y devuelve el foco al botón que la abrió.
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  titulo: ReactNode;
  alCerrar(): void;
  children: ReactNode;
  ancha?: boolean;
}

const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Ventana({ titulo, alCerrar, children, ancha }: Props) {
  const idTitulo = useId();
  const caja = useRef<HTMLDivElement>(null);
  const cerrar = useRef(alCerrar);
  cerrar.current = alCerrar;

  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    const primero = caja.current?.querySelector<HTMLElement>('[autofocus], ' + ENFOCABLES);
    (primero ?? caja.current)?.focus();
    document.body.classList.add('con-ventana');

    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); cerrar.current(); return; }
      if (e.key !== 'Tab' || !caja.current) return;
      const lista = [...caja.current.querySelectorAll<HTMLElement>(ENFOCABLES)];
      if (lista.length === 0) return;
      const [a, z] = [lista[0], lista[lista.length - 1]];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('keydown', tecla);
      document.body.classList.remove('con-ventana');
      anterior?.focus?.();
    };
  }, []);

  return createPortal(
    <div className="ventana-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget) alCerrar(); }}>
      <div ref={caja} className={'ventana' + (ancha ? ' ventana-ancha' : '')} role="dialog" aria-modal="true" aria-labelledby={idTitulo} tabIndex={-1}>
        <header className="ventana-cabecera">
          <h2 id={idTitulo}>{titulo}</h2>
          <button type="button" className="ventana-cerrar" onClick={alCerrar} aria-label="Cerrar">×</button>
        </header>
        <div className="ventana-cuerpo">{children}</div>
      </div>
    </div>,
    document.body
  );
}
