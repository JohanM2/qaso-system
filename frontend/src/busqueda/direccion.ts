// El buscador general abre documentos y pantallas con algo ya elegido por la
// dirección (/compras?orden=OC-000012, /movimientos?tipo=SALIDA). La pantalla lee el dato una vez, lo usa y lo quita de
// la dirección: así, si se vuelve a elegir lo mismo en el buscador, se abre de nuevo.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

export function useAbrirDesdeDireccion(clave: string, alAbrir: (valor: string) => void): void {
  const [params, setParams] = useSearchParams();
  const valor = params.get(clave);
  const abrir = useRef(alAbrir);
  abrir.current = alAbrir;
  useEffect(() => {
    if (!valor) return;
    abrir.current(valor);
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.delete(clave);
      return n;
    }, { replace: true });
  }, [valor, clave, setParams]);
}

/**
 * Fila elegida en el buscador (/usuarios?usuario=ana): se marca, se muestra y su primer campo o botón recibe el foco
 * apenas la lista está lista. Devuelve el valor elegido (para marcar la fila) o null.
 */
export function useFilaElegida(clave: string, atributo: string, listo: boolean): string | null {
  const [elegida, setElegida] = useState<{ valor: string; vez: number } | null>(null);
  useAbrirDesdeDireccion(clave, (valor) => setElegida((e) => ({ valor, vez: (e?.vez ?? 0) + 1 })));
  useEffect(() => {
    if (!elegida || !listo) return;
    const fila = document.querySelector<HTMLElement>(`[${atributo}="${CSS.escape(elegida.valor)}"]`);
    if (!fila) return;
    fila.scrollIntoView({ block: 'center' });
    fila.querySelector<HTMLElement>('input, select, button, a[href]')?.focus({ preventScroll: true });
  }, [elegida, listo, atributo]);
  return elegida?.valor ?? null;
}

/** Número de un documento escrito como «T-000005» o «5» (null si no es un número). */
export function numeroDocumento(texto: string): number | null {
  const m = /^(?:[a-z]+-?)?0*(\d{1,9})$/i.exec(texto.trim());
  const n = m ? Number(m[1]) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
