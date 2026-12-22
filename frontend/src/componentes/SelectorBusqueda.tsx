// Una lista para elegir (proveedores, usuarios) que se puede buscar escribiendo.
// - Con pocas opciones (20 o menos) es la lista normal del navegador, igual que antes: el navegador las muestra todas
//   sin bajar y elegir con dos toques es más rápido que escribir (modelo KLM). Con más, hay que bajar y buscar con la vista.
// - Con más de 20, es un campo donde se escribe parte del nombre (o del NIT, en los proveedores) y se elige de la lista:
//   sin importar mayúsculas ni tildes y con las palabras en cualquier orden, con lo que coincide resaltado.
// - Accesible: patrón «combobox» de ARIA 1.2 (flechas, Enter, Escape) y un aviso con cuántas opciones hay.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { normalizar } from '../busqueda/texto';
import { Resaltado } from './SelectorProducto';

export interface OpcionLista {
  valor: string;
  texto: string;
  /** Lo que ayuda a reconocerla (el NIT, el nombre completo): también se busca. */
  detalle?: string;
  inactiva?: boolean;
}

/** Con más opciones que estas, la lista se puede buscar escribiendo. */
export const MAX_LISTA_NORMAL = 20;

interface Props {
  id: string;
  valor: string;
  alCambiar(v: string): void;
  opciones: OpcionLista[];
  /** La opción «ninguna»: «Todos» en un filtro, «Elija el proveedor» en un formulario. */
  textoVacio: string;
  /** En un filtro, la opción «ninguna» se puede elegir (quita el filtro). En un formulario, no. */
  vacioElegible?: boolean;
  obligatorio?: boolean;
  /** Para el aviso del lector de pantalla y el texto de ayuda: «proveedores», «usuarios». */
  nombrePlural: string;
  /**
   * Las opciones todavía no llegan: se muestra la lista desactivada con «Cargando…». Así no cambia de forma (de lista a
   * campo para escribir) mientras alguien la está usando.
   */
  cargando?: boolean;
}

/**
 * ¿La opción tiene todas las palabras escritas, en su texto o su detalle? Sin importar mayúsculas ni tildes; los
 * números se comparan también sin puntos ni espacios («900.123.456» encuentra «NIT 900123456-8»).
 */
export function coincideOpcion(o: OpcionLista, escrito: string): boolean {
  const donde = normalizar(o.texto + ' ' + (o.detalle ?? ''));
  const compacto = donde.replace(/[.\s]/g, '');
  return normalizar(escrito).split(' ').filter(Boolean).every((p) => {
    const p2 = p.replace(/\./g, '');
    return donde.includes(p) || (p2 !== '' && compacto.includes(p2));
  });
}

/** Texto de una opción en la lista normal: «Ferretería La Prueba · NIT 800197268-4» o «Proveedor viejo (inactivo)». */
const textoOpcion = (o: OpcionLista) => o.texto + (o.detalle ? ` · ${o.detalle}` : '') + (o.inactiva ? ' (inactivo)' : '');

export function SelectorBusqueda(props: Props) {
  const { id, valor, alCambiar, opciones, textoVacio, obligatorio = false, cargando = false, nombrePlural } = props;
  if (cargando) {
    return <select id={id} value="" disabled required={obligatorio}><option value="">{`Cargando ${nombrePlural}…`}</option></select>;
  }
  if (opciones.length <= MAX_LISTA_NORMAL) {
    return (
      <select id={id} value={valor} onChange={(e) => alCambiar(e.target.value)} required={obligatorio}>
        <option value="">{textoVacio}</option>
        {opciones.map((o) => <option key={o.valor} value={o.valor}>{textoOpcion(o)}</option>)}
      </select>
    );
  }
  return <ListaConBusqueda {...props} />;
}

function ListaConBusqueda({ id, valor, alCambiar, opciones, textoVacio, vacioElegible = false, obligatorio = false, nombrePlural }: Props) {
  const idLista = useId();
  const campo = useRef<HTMLInputElement>(null);
  const elegida = opciones.find((o) => o.valor === valor) ?? null;
  // null: el campo muestra la opción elegida; texto: lo que la persona está escribiendo
  const [escrito, setEscrito] = useState<string | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(-1);
  const [anuncio, setAnuncio] = useState('');

  const buscando = escrito !== null && escrito.trim() !== '';
  const filtradas = useMemo(() => (buscando ? opciones.filter((o) => coincideOpcion(o, escrito!)) : opciones), [buscando, escrito, opciones]);
  const lista: OpcionLista[] = vacioElegible && !buscando ? [{ valor: '', texto: textoVacio }, ...filtradas] : filtradas;

  useEffect(() => {
    if (!abierto) return;
    setAnuncio(buscando
      ? (filtradas.length === 0 ? `No encontramos ${nombrePlural} con «${escrito!.trim()}».` : `${filtradas.length === 1 ? '1 opción' : `${filtradas.length} opciones`}. Use las flechas para elegir.`)
      : `${opciones.length} ${nombrePlural}. Escriba para buscar o use las flechas.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, buscando, filtradas.length]);

  const cierre = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(cierre.current), []);

  function abrir() { clearTimeout(cierre.current); setAbierto(true); }
  function elegir(o: OpcionLista) {
    alCambiar(o.valor);
    setEscrito(null);
    setAbierto(false);
    setActivo(-1);
    setAnuncio(o.valor ? `Elegido: ${o.texto}.` : `${textoVacio}.`);
  }
  function salir() {
    // Si escribió y no eligió: con el campo vacío (y si se puede) queda sin elegir; si no, vuelve a lo que estaba
    if (escrito !== null && escrito.trim() === '' && vacioElegible) alCambiar('');
    setEscrito(null);
    setAbierto(false);
    setActivo(-1);
  }

  const visible = abierto;
  const mostrado = escrito ?? (elegida ? elegida.texto : '');

  // La lista puede ser más ancha que el campo (computador): si no cabe hacia la derecha, se alinea al borde derecho
  const marco = useRef<HTMLDivElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const [aLaDerecha, setALaDerecha] = useState(false);
  useLayoutEffect(() => {
    if (!visible || !marco.current || !caja.current) return;
    setALaDerecha(marco.current.getBoundingClientRect().left + caja.current.offsetWidth > document.documentElement.clientWidth - 8);
  }, [visible]);

  return (
    <div ref={marco} className="selector-producto selector-busqueda">
      <input id={id} ref={campo} value={mostrado} autoComplete="off" spellCheck={false} maxLength={100} required={obligatorio}
        role="combobox" aria-expanded={visible && lista.length > 0} aria-controls={idLista} aria-autocomplete="list"
        aria-activedescendant={visible && activo >= 0 && activo < lista.length ? `${idLista}-${activo}` : undefined}
        placeholder={elegida ? undefined : textoVacio}
        onChange={(e) => { setEscrito(e.target.value); setActivo(-1); abrir(); }}
        onFocus={(e) => { abrir(); e.currentTarget.select(); }}
        onClick={abrir}
        onBlur={() => { clearTimeout(cierre.current); cierre.current = setTimeout(salir, 150); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!visible) { abrir(); setActivo(0); return; }
            setActivo((a) => (e.key === 'ArrowDown' ? Math.min(a + 1, lista.length - 1) : Math.max(a - 1, 0)));
            return;
          }
          if (e.key === 'Escape' && visible) { e.preventDefault(); setEscrito(null); setAbierto(false); setActivo(-1); return; }
          if (e.key === 'Enter' && visible) {
            const o = activo >= 0 ? lista[activo] : buscando && filtradas.length >= 1 ? filtradas[0] : undefined;
            if (o) { e.preventDefault(); elegir(o); }
          }
        }} />
      {visible && (
        <div ref={caja} className={'selector-lista' + (aLaDerecha ? ' a-la-derecha' : '')}>
          {lista.length > 0 && (
            <ul id={idLista} role="listbox" aria-label={buscando ? `${nombrePlural} que coinciden` : nombrePlural}>
              {lista.map((o, i) => (
                <li key={o.valor || 'vacio'} id={`${idLista}-${i}`} role="option" aria-selected={i === activo || (!buscando && o.valor === valor && activo < 0)}
                  className={'selector-opcion' + (i === activo ? ' activa' : '') + (o.inactiva ? ' inactiva' : '') + (o.valor === valor ? ' elegida' : '')}
                  onMouseDown={(e) => { e.preventDefault(); elegir(o); }}>
                  <span className="selector-nombre"><Resaltado texto={o.texto} buscado={buscando ? escrito! : ''} /></span>
                  {(o.detalle || o.inactiva) && (
                    <span className="selector-detalle">
                      {o.detalle && <span><Resaltado texto={o.detalle} buscado={buscando ? escrito! : ''} /></span>}
                      {o.inactiva && <span className="etiqueta-estado estado-inactivo">Inactivo</span>}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {lista.length === 0 && <p className="selector-vacio">No encontramos {nombrePlural} con «{escrito!.trim()}». Revise lo que escribió.</p>}
        </div>
      )}
      <span className="solo-lectores" role="status" aria-live="polite">{anuncio}</span>
    </div>
  );
}
