// Términos del glosario marcados en las pantallas. Al tocarlos (o con Enter) muestran su significado en una
// burbuja, con un enlace a la pantalla Ayuda.
//
// La burbuja usa el atributo popover del navegador: queda por encima de todo (no la recortan las tablas con
// desplazamiento), se cierra al tocar fuera o con Escape, y el navegador le dice a los lectores de pantalla si está
// abierta. Solo falta ubicarla junto al término, que es lo que hace posicionar().
import { Fragment, useEffect, useId, useRef, type ReactNode } from 'react';
import { Link } from 'react-router';
import { PATRON_TERMINO, terminoPorId } from './glosario';

const MARGEN = 8;

function posicionar(boton: HTMLElement, burbuja: HTMLElement): void {
  const b = boton.getBoundingClientRect();
  const ancho = burbuja.offsetWidth, alto = burbuja.offsetHeight;
  const izquierda = Math.min(Math.max(MARGEN, b.left), window.innerWidth - ancho - MARGEN);
  let arriba = b.bottom + 6;
  // Si no cabe debajo y sí arriba, va arriba
  if (arriba + alto > window.innerHeight - MARGEN && b.top - 6 - alto >= MARGEN) arriba = b.top - 6 - alto;
  burbuja.style.left = Math.max(MARGEN, izquierda) + 'px';
  burbuja.style.top = Math.max(MARGEN, arriba) + 'px';
}

interface Props {
  /** Identificador del término en el glosario (glosario.ts). */
  id: string;
  /** Texto que se ve; si falta, el nombre del término. */
  children?: ReactNode;
  /** «icono»: un botón «?» junto a la etiqueta de un campo o el título de una columna. */
  variante?: 'texto' | 'icono';
}

export function Termino({ id, children, variante = 'texto' }: Props) {
  const t = terminoPorId(id);
  const idBurbuja = 'termino-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const boton = useRef<HTMLButtonElement>(null);
  const burbuja = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const p = burbuja.current, b = boton.current;
    if (!p || !b) return;
    const ubicar = () => posicionar(b, p);
    const alCambiar = (e: Event) => {
      if ((e as ToggleEvent).newState === 'open') {
        ubicar();
        window.addEventListener('scroll', ubicar, true);
        window.addEventListener('resize', ubicar);
      } else {
        window.removeEventListener('scroll', ubicar, true);
        window.removeEventListener('resize', ubicar);
      }
    };
    p.addEventListener('toggle', alCambiar);
    return () => {
      p.removeEventListener('toggle', alCambiar);
      window.removeEventListener('scroll', ubicar, true);
      window.removeEventListener('resize', ubicar);
    };
  }, []);

  if (!t) return <>{children}</>;
  const icono = variante === 'icono';
  return (
    <>
      <button ref={boton} type="button" className={icono ? 'termino-icono' : 'termino'} popoverTarget={idBurbuja}
        aria-label={icono ? `¿Qué es «${t.termino}»?` : undefined} data-termino={t.id}>
        {icono ? '?' : (children ?? t.termino)}
      </button>
      <span ref={burbuja} id={idBurbuja} popover="auto" className="termino-burbuja" data-termino-burbuja={t.id}>
        <strong className="termino-nombre">{t.termino}</strong>
        <span className="termino-definicion">{t.definicion}</span>
        <Link to={'/ayuda#' + t.id} className="termino-enlace" onClick={() => burbuja.current?.hidePopover?.()}>Ver en la Ayuda</Link>
      </span>
    </>
  );
}

/**
 * Texto con términos marcados: «Cada [[bodega|bodega]] tiene su propio [[stock|stock]].» muestra las palabras
 * «bodega» y «stock» como términos del glosario. Un texto sin marcas se muestra tal cual.
 */
export function TextoConTerminos({ texto }: { texto: string }) {
  const partes: ReactNode[] = [];
  let ultimo = 0;
  for (const m of texto.matchAll(PATRON_TERMINO)) {
    if (m.index > ultimo) partes.push(texto.slice(ultimo, m.index));
    partes.push(<Termino key={m.index} id={m[2]}>{m[1]}</Termino>);
    ultimo = m.index + m[0].length;
  }
  if (ultimo < texto.length) partes.push(texto.slice(ultimo));
  return <>{partes.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}
