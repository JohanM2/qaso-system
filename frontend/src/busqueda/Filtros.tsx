// Listas y filtros más simples, con el mismo estilo en todas las listas.
// - Una caja «Buscar» que busca en todo lo que muestra la lista (en el servidor, 300 ms después de la última tecla).
// - Los demás filtros, plegados en «Más filtros» (se abre solo si llega un filtro ya elegido, por ejemplo desde el
//   buscador general), y un botón visible «Quitar filtros».
// - Fechas con un toque (FechasRapidas): «Hoy», «Esta semana», «Este mes», «Mes pasado», «Últimos 30 días» y
//   «Otras fechas» (los dos calendarios).
// - Cada lista dice cuántos encontró y, si no hay nada, qué hacer (ResultadoLista).
// Los filtros quedan en la dirección de la página (useFiltrosDireccion): al volver atrás no se pierden.
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Mensaje } from '../componentes/Mensaje';
import { PERIODOS_RAPIDOS, rangoDe, textoRango, type Periodo } from './fechas';

const DEMORA_MS = 300;

/**
 * Filtros de una lista guardados en la dirección (?texto=guantes&estado=ABIERTAS). Lo que es igual al valor
 * predeterminado no se escribe. Los cambios reemplazan la entrada del historial (no la agregan).
 */
export function useFiltrosDireccion<T extends Record<string, string>>(predeterminados: T) {
  const [params, setParams] = useSearchParams();
  const filtros = { ...predeterminados };
  for (const k of Object.keys(predeterminados) as (keyof T)[]) {
    const v = params.get(k as string);
    if (v !== null) filtros[k] = v as T[keyof T];
  }
  const base = useRef(predeterminados);
  base.current = predeterminados;
  const cambiar = useCallback((parcial: Partial<T>) => setParams((p) => {
    const n = new URLSearchParams(p);
    for (const [k, v] of Object.entries(parcial)) {
      if (v === undefined) continue;
      if (v === base.current[k]) n.delete(k);
      else n.set(k, v as string);
    }
    return n;
  }, { replace: true }), [setParams]);
  const quitar = useCallback(() => setParams((p) => {
    const n = new URLSearchParams(p);
    for (const k of Object.keys(base.current)) n.delete(k);
    return n;
  }, { replace: true }), [setParams]);
  return { filtros, cambiar, quitar };
}

/** La caja «Buscar» de una lista. «ejemplo» dice en qué busca («Número, proveedor o producto»). */
export function CajaBuscar({ id, valor, alCambiar, ejemplo, queBusca }: {
  id: string; valor: string; alCambiar(v: string): void; ejemplo: string; queBusca: string;
}) {
  const [escrito, setEscrito] = useState(valor);
  const enviado = useRef(valor);
  const avisar = useRef(alCambiar);
  avisar.current = alCambiar;
  // Si la dirección cambia por otra razón («Quitar filtros», volver atrás), la caja muestra lo nuevo
  useEffect(() => {
    if (valor !== enviado.current) { enviado.current = valor; setEscrito(valor); }
  }, [valor]);
  const enviar = useCallback((v: string) => {
    const limpio = v.trim();
    if (limpio === enviado.current) return;
    enviado.current = limpio;
    avisar.current(limpio);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => enviar(escrito), DEMORA_MS);
    return () => clearTimeout(t);
  }, [escrito, enviar]);
  return (
    <div className="caja-buscar">
      <label htmlFor={id}>Buscar</label>
      <span className="caja-buscar-campo">
        <span className="lupa" aria-hidden="true" />
        <input id={id} type="search" value={escrito} onChange={(e) => setEscrito(e.target.value)} placeholder={ejemplo}
          autoComplete="off" spellCheck={false} maxLength={100} enterKeyHint="search" aria-describedby={id + '-que'}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enviar(escrito); } }} />
      </span>
      <span id={id + '-que'} className="solo-lectores">{queBusca}</span>
    </div>
  );
}

/**
 * La barra de una lista: «Buscar», los filtros que siempre se ven, «Más filtros» (plegado) y «Quitar filtros».
 * «elegidosPlegados» es cuántos filtros de «Más filtros» están elegidos: se ve en el botón y, si sube (por ejemplo,
 * al llegar desde el buscador general con un proveedor), «Más filtros» se abre solo.
 */
export function BarraLista({ buscar, visibles, plegados, elegidosPlegados = 0, hayFiltros, alQuitar }: {
  buscar: ReactNode; visibles?: ReactNode; plegados?: ReactNode; elegidosPlegados?: number; hayFiltros: boolean; alQuitar(): void;
}) {
  const idPanel = useId();
  const [abierto, setAbierto] = useState(elegidosPlegados > 0);
  const antes = useRef(elegidosPlegados);
  useEffect(() => {
    if (elegidosPlegados > antes.current) setAbierto(true);
    antes.current = elegidosPlegados;
  }, [elegidosPlegados]);
  return (
    <div className="barra-lista">
      <div className="barra-lista-fila">
        {buscar}
        {visibles}
        {(plegados || hayFiltros) && (
          <div className="barra-lista-botones">
            {plegados && (
              <button type="button" className={'boton boton-secundario boton-mas-filtros' + (abierto ? ' abierto' : '')} aria-expanded={abierto} aria-controls={idPanel}
                aria-label={elegidosPlegados > 0 ? `Más filtros ${elegidosPlegados} ${elegidosPlegados === 1 ? 'elegido' : 'elegidos'}` : undefined}
                onClick={() => setAbierto(!abierto)}>
                Más filtros
                {elegidosPlegados > 0 && <>{' '}<span className="insignia" aria-hidden="true">{elegidosPlegados}</span></>}
              </button>
            )}
            {hayFiltros && <button type="button" className="boton boton-texto" onClick={alQuitar}>Quitar filtros</button>}
          </div>
        )}
      </div>
      {plegados && <div id={idPanel} className="barra-lista-mas rejilla" hidden={!abierto}>{plegados}</div>}
    </div>
  );
}

/**
 * Fechas con un toque. «opcional»: en las listas, la primera opción es «Cualquier fecha» (sin filtro). Con «Otras
 * fechas» aparecen los dos calendarios («Desde» y «Hasta»). Debajo dice qué fechas son.
 */
export function FechasRapidas({ id, leyenda, periodo, desde, hasta, alCambiar, opcional = false, max }: {
  id: string; leyenda: string; periodo: Periodo; desde: string; hasta: string;
  alCambiar(cambio: { periodo: Periodo; desde: string; hasta: string }): void; opcional?: boolean; max?: string;
}) {
  const opciones: { valor: Periodo; texto: string }[] = [
    ...(opcional ? [{ valor: '' as Periodo, texto: 'Cualquier fecha' }] : []),
    ...PERIODOS_RAPIDOS,
    { valor: 'otras', texto: 'Otras fechas' }
  ];
  const rango = rangoDe(periodo, desde, hasta);
  function elegir(p: Periodo) {
    // «Otras fechas» empieza con las del período que estaba elegido, para cambiar solo una
    if (p === 'otras') alCambiar({ periodo: p, desde: rango.desde || desde, hasta: rango.hasta || hasta });
    else alCambiar({ periodo: p, desde: '', hasta: '' });
  }
  const descripcion = periodo === '' ? '' : textoRango(rango.desde, rango.hasta);
  return (
    <fieldset className="fechas-rapidas campo-ancho" aria-describedby={descripcion ? id + '-rango' : undefined}>
      <legend>{leyenda}</legend>
      <div className="fechas-rapidas-opciones">
        {opciones.map((o) => (
          <label key={o.valor || 'todas'} className={'fecha-rapida' + (periodo === o.valor ? ' elegida' : '')}>
            <input type="radio" name={id} value={o.valor} checked={periodo === o.valor} onChange={() => elegir(o.valor)} />
            <span>{o.texto}</span>
          </label>
        ))}
      </div>
      {periodo === 'otras' && (
        <div className="fechas-rapidas-calendarios">
          <div className="campo">
            <label htmlFor={id + '-desde'}>Desde</label>
            <input id={id + '-desde'} type="date" value={desde} max={hasta || max} onChange={(e) => alCambiar({ periodo, desde: e.target.value, hasta })} />
          </div>
          <div className="campo">
            <label htmlFor={id + '-hasta'}>Hasta</label>
            <input id={id + '-hasta'} type="date" value={hasta} min={desde || undefined} max={max} onChange={(e) => alCambiar({ periodo, desde, hasta: e.target.value })} />
          </div>
        </div>
      )}
      {descripcion && <p id={id + '-rango'} className="fechas-rapidas-rango">{descripcion}.</p>}
    </fieldset>
  );
}

/** Une frases con comas y una «o» al final: «quite el filtro de proveedor o elija otras fechas». */
export function unirConO(frases: string[]): string {
  return frases.length <= 1 ? (frases[0] ?? '') : `${frases.slice(0, -1).join(', ')} o ${frases[frases.length - 1]}`;
}

const conMayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Lo que dice la lista cuando no encontró nada, según lo escrito en «Buscar» y los filtros elegidos. */
export function textoSinResultados(plural: string, texto: string, sugerencias: string[], queBusca: string): string {
  if (texto && sugerencias.length) return `No encontramos ${plural} con «${texto}» y estos filtros. ${conMayuscula(unirConO(['revise lo que escribió', ...sugerencias]))}.`;
  if (texto) return `No encontramos ${plural} con «${texto}». Revise cómo lo escribió o busque por ${queBusca}.`;
  return `No hay ${plural} con estos filtros. ${conMayuscula(unirConO(sugerencias))}.`;
}

/** «Se encontraron 12 órdenes de compra.» y, si llegó al límite, cómo encontrar las anteriores. */
export function textoCuantos(cantidad: number, singular: string, plural: string, femenino: boolean, limite?: number, extra?: string): string {
  let t = `Se ${cantidad === 1 ? 'encontró' : 'encontraron'} ${cantidad} ${cantidad === 1 ? singular : plural}${extra ? ' ' + extra : ''}.`;
  if (limite !== undefined && cantidad >= limite) {
    const a = femenino ? 'las' : 'los';
    t += ` Se ven ${a} ${limite} más recientes: escriba en «Buscar» para encontrar ${a} anteriores.`;
  }
  return t;
}

/**
 * Cuántos encontró la lista o, si no encontró nada, qué hacer (con el botón «Quitar filtros»):
 * - con «Buscar»: «No encontramos órdenes de compra con «xyz». Revise cómo lo escribió o busque por …»;
 * - con filtros: «No hay órdenes de compra con estos filtros. Quite el filtro de proveedor o elija otras fechas.»
 * Va en una región que el lector de pantalla anuncia cada vez que cambia.
 */
export function ResultadoLista({ cantidad, singular, plural, femenino = false, limite, texto, sugerencias, queBusca, alQuitar, vacio, extra }: {
  cantidad: number; singular: string; plural: string; femenino?: boolean; limite?: number; texto: string;
  /** Qué hacer con cada filtro elegido: «quite el filtro de proveedor», «elija otras fechas». */
  sugerencias: string[];
  /** En qué busca la caja: «el número, el proveedor o un producto». */
  queBusca: string;
  alQuitar(): void;
  /** Lo que se dice cuando la lista está vacía sin filtros (todavía no hay nada). */
  vacio: ReactNode;
  /** Algo más después del número («por $ 30.000»). */
  extra?: string;
}) {
  const hayFiltros = texto !== '' || sugerencias.length > 0;
  return (
    <>
      <div className="resultado-lista" role="status">
        {cantidad === 0 && hayFiltros ? (
          <Mensaje tipo="aviso" sinAnuncio accion={<button type="button" className="boton boton-chico boton-secundario" onClick={alQuitar}>Quitar filtros</button>}>
            {textoSinResultados(plural, texto, sugerencias, queBusca)}
          </Mensaje>
        ) : cantidad > 0 && <p className="texto-ayuda">{textoCuantos(cantidad, singular, plural, femenino, limite, extra)}</p>}
      </div>
      {cantidad === 0 && !hayFiltros && vacio}
    </>
  );
}
