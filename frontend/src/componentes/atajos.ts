import { useEffect, type RefObject } from 'react';

/** Ctrl+S (o Cmd+S) envía el formulario de la pantalla. */
export function useGuardarConTeclado(formulario: RefObject<HTMLFormElement | null>): void {
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !document.body.classList.contains('con-ventana')) {
        e.preventDefault();
        formulario.current?.requestSubmit();
      }
    };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [formulario]);
}
