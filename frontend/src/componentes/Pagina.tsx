import { useEffect, type ReactNode } from 'react';
import { ComoFunciona } from '../ayuda/ComoFunciona';
import type { PantallaGuia } from '../ayuda/guias';
import { Termino, TextoConTerminos } from '../ayuda/Termino';

/**
 * Encabezado de cada pantalla; también fija el título de la pestaña del navegador.
 * La descripción puede marcar términos del glosario ([[stock|stock]]) y, con «guia», la pantalla muestra el
 * bloque plegable «¿Cómo funciona esta pantalla?».
 */
export function Pagina({ titulo, descripcion, children, acciones, guia }: {
  titulo: string; descripcion?: string; children: ReactNode; acciones?: ReactNode; guia?: PantallaGuia;
}) {
  useEffect(() => { document.title = `${titulo} · QASO SYSTEM`; }, [titulo]);
  return (
    <section className="pagina" aria-labelledby="titulo-pagina">
      <header className="pagina-cabecera">
        <div>
          <h1 id="titulo-pagina" tabIndex={-1}>{titulo}</h1>
          {descripcion && <p className="pagina-descripcion"><TextoConTerminos texto={descripcion} /></p>}
        </div>
        {acciones && <div className="pagina-acciones">{acciones}</div>}
      </header>
      {guia && <ComoFunciona pantalla={guia} />}
      {children}
    </section>
  );
}

/** Bloque con título dentro de una pantalla. */
export function Bloque({ titulo, children, acciones, id }: { titulo?: string; children: ReactNode; acciones?: ReactNode; id?: string }) {
  return (
    <section className="bloque" aria-label={titulo} id={id}>
      {(titulo || acciones) && (
        <header className="bloque-cabecera">
          {titulo && <h2>{titulo}</h2>}
          {acciones && <div className="bloque-acciones">{acciones}</div>}
        </header>
      )}
      <div className="bloque-cuerpo">{children}</div>
    </section>
  );
}

/**
 * Campo de formulario con su etiqueta y, si hace falta, una ayuda.
 * Con «termino», junto a la etiqueta va un botón «?» que explica la palabra (glosario).
 */
export function Campo({ etiqueta, id, children, ayuda, ancho, termino }: {
  etiqueta: string; id: string; children: ReactNode; ayuda?: string; ancho?: boolean; termino?: string;
}) {
  // La ayuda queda unida a su campo (aria-describedby), así el lector de pantalla la lee al entrar al campo
  useEffect(() => {
    if (!ayuda) return;
    const control = document.getElementById(id);
    const idAyuda = id + '-ayuda';
    const actual = control?.getAttribute('aria-describedby') ?? '';
    if (control && !actual.split(/\s+/).includes(idAyuda)) control.setAttribute('aria-describedby', (actual + ' ' + idAyuda).trim());
  }, [id, ayuda]);
  return (
    <div className={'campo' + (ancho ? ' campo-ancho' : '')}>
      {termino
        ? <span className="campo-etiqueta"><label htmlFor={id}>{etiqueta}</label><Termino id={termino} variante="icono" /></span>
        : <label htmlFor={id}>{etiqueta}</label>}
      {children}
      {ayuda && <small id={id + '-ayuda'} className="campo-ayuda">{ayuda}</small>}
    </div>
  );
}
