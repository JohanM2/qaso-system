// Elegir un producto escribiendo parte de su nombre o de su código.
// Reemplaza a AutocompletarCodigo (que solo encontraba códigos que empezaban por lo escrito).
//
// - Busca en el nombre, el código, el grupo y el código de barras, sin importar mayúsculas ni tildes y con las
//   palabras en cualquier orden (GET /api/productos/sugerencias?texto=). La lista muestra el nombre en grande y,
//   debajo, el código, la unidad y el grupo, con lo que coincide resaltado. Con «bodega», también el stock.
// - Al elegir, el campo queda con el código del producto (lo que envían los formularios) y debajo aparece una línea
//   que confirma cuál es. Escribir el código completo también lo confirma, como antes.
// - Con el campo vacío muestra los «Usados hace poco» de esa persona; si nada coincide, ofrece «¿Quiso decir…?».
// - Si se escribe un nombre y no se elige de la lista, el formulario no se envía: pide elegirlo.
// - Como antes: botón «Escanear» con la cámara y lectores USB o Bluetooth (escriben el código y Enter).
//   lector="resolver" cambia lo leído por el código del producto; lector="enviar" (conteo físico) envía lo leído.
// - Accesible: patrón «combobox» de ARIA 1.2 (flechas, Enter, Escape) y un aviso para el lector de pantalla con
//   cuántos productos hay.
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../api/cliente';
import { guardarReciente, leerRecientes, type ProductoReciente } from '../busqueda/recientes';
import { partesResaltadas } from '../busqueda/texto';
import { BotonEscanear, identificar } from '../escaner/BotonEscanear';
import { pareceEscaneado } from '../escaner/codigos';
import { useSesion } from '../sesion/Sesion';
import { fmtNum } from '../util/formato';
import { textoError } from './Mensaje';

export interface OpcionProducto {
  codigo: string;
  nombre: string;
  unidad: string;
  grupo: string;
  codigoBarras?: string;
  activo?: boolean;
  /** Stock en la bodega pedida (solo si se pidió una). */
  cantidad?: number;
}

export interface RespuestaSugerencias {
  productos: OpcionProducto[];
  hayMas: boolean;
  quisoDecir: string | null;
  bodega?: { codigo: string; nombre: string };
}

interface Props {
  id: string;
  /** Lo escrito en el campo (o el código del producto elegido). */
  valor: string;
  alCambiar(v: string): void;
  /** Botón «Escanear» con la cámara al lado del campo. */
  escaner?: boolean;
  /** Código de la bodega (o TODAS) para mostrar el stock de cada producto. Sin bodega no se muestra. */
  bodega?: string;
  /** Incluir los productos inactivos, marcados (Kardex y filtros). En los formularios de registro, no. */
  inactivos?: boolean;
  /** Qué hace el Enter de un lector USB: cambiar lo leído por el código («resolver») o enviar el formulario («enviar»). */
  lector?: 'resolver' | 'enviar';
  /** Campo obligatorio del formulario (por defecto sí). */
  obligatorio?: boolean;
  /** Avisa cuál es el producto elegido (o null si ninguno). */
  alElegir?(p: OpcionProducto | null): void;
  /** Id de un texto de ayuda que también describe el campo (el «-ayuda» de Campo): este componente maneja aria-describedby. */
  describidoPor?: string;
}

const DEMORA_MS = 200;
export const TEXTO_ELEGIR = 'Elija el producto en la lista de sugerencias.';
const esDireccion = (v: string) => /^https?:\/\//i.test(v);

/** Texto del stock: «Hay 24 cajas en Bodega principal» o «No hay en Bodega principal». */
export function textoStock(cantidad: number, unidad: string, bodega?: { codigo: string; nombre: string }): string {
  const donde = bodega ? (bodega.codigo === 'TODAS' ? ' en todas las bodegas' : ` en ${bodega.nombre}`) : '';
  return cantidad > 0 ? `Hay ${fmtNum(cantidad)} ${unidad.toLowerCase()}${donde}` : `No hay${donde}`;
}

/** El texto con lo buscado resaltado (sin importar tildes ni mayúsculas). También lo usa el buscador general. */
export function Resaltado({ texto, buscado }: { texto: string; buscado: string }): ReactNode {
  return partesResaltadas(texto, buscado).map((p, i) => (p.resaltado ? <mark key={i}>{p.texto}</mark> : <span key={i}>{p.texto}</span>));
}

export function SelectorProducto({ id, valor, alCambiar, escaner = true, bodega, inactivos = false, lector = 'resolver', obligatorio = true, alElegir, describidoPor }: Props) {
  const { sesion } = useSesion();
  const usuario = sesion?.usuario ?? '';
  const idLista = useId();
  const campo = useRef<HTMLInputElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(-1);
  const [consulta, setConsulta] = useState(valor.trim());
  const [aviso, setAviso] = useState('');
  const [elegido, setElegido] = useState<OpcionProducto | null>(null);
  const [recientes, setRecientes] = useState<ProductoReciente[]>([]);
  const [anuncio, setAnuncio] = useState('');

  const escrito = valor.trim();
  const codigoEscrito = escrito.toUpperCase();

  useEffect(() => {
    const t = setTimeout(() => setConsulta(escrito), DEMORA_MS);
    return () => clearTimeout(t);
  }, [escrito]);

  const q = useQuery({
    queryKey: ['sugerencias', consulta, bodega ?? '', inactivos],
    queryFn: () => api.get<RespuestaSugerencias>('/productos/sugerencias', { texto: consulta, bodega, inactivos: inactivos ? 'true' : undefined }),
    enabled: consulta !== '' && !esDireccion(consulta),
    staleTime: 10_000,
    placeholderData: (anterior) => anterior
  });
  // Los resultados corresponden a lo que está escrito ahora (no a una búsqueda anterior)
  const alDia = q.isSuccess && !q.isPlaceholderData && consulta === escrito;
  const datos = escrito !== '' && !esDireccion(escrito) ? q.data : undefined;
  const resultados = datos?.productos ?? [];

  // ¿Lo escrito es un producto? Su código exacto (en el conteo también su código de barras, porque se envía tal cual)
  const coincide = (p: OpcionProducto) => p.codigo.toUpperCase() === codigoEscrito || (lector === 'enviar' && !!p.codigoBarras && p.codigoBarras === escrito);
  const exacto = alDia ? resultados.find(coincide) : undefined;
  const confirmado: OpcionProducto | null = exacto ?? (elegido && elegido.codigo.toUpperCase() === codigoEscrito && escrito !== '' ? elegido : null);

  const viendoRecientes = escrito === '' && recientes.length > 0;
  const opciones: OpcionProducto[] = viendoRecientes ? recientes : datos ? resultados : [];
  const sinResultados = alDia && escrito !== '' && resultados.length === 0;
  const visible = abierto && (viendoRecientes || (escrito !== '' && !confirmado && (opciones.length > 0 || sinResultados)));
  const buscado = datos?.quisoDecir ?? consulta;

  // Avisa al formulario cuál es el producto elegido (los filtros lo usan)
  const avisarEleccion = useRef(alElegir);
  avisarEleccion.current = alElegir;
  const claveConfirmado = confirmado?.codigo ?? '';
  useEffect(() => { avisarEleccion.current?.(confirmado); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [claveConfirmado]);

  // «Usados hace poco»: se recuerda cada producto confirmado
  useEffect(() => {
    if (confirmado && usuario) setRecientes(guardarReciente(usuario, confirmado));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claveConfirmado, usuario]);

  // Si se escribió un nombre y no se eligió de la lista, el formulario no se envía
  useEffect(() => {
    const falta = escrito !== '' && !confirmado && alDia && resultados.length > 0 && !(lector === 'enviar' && pareceEscaneado(escrito));
    campo.current?.setCustomValidity(falta ? TEXTO_ELEGIR : '');
  }, [escrito, confirmado, alDia, resultados.length, lector]);

  // Aviso para el lector de pantalla cuando llegan los resultados
  useEffect(() => {
    if (!abierto) return;
    if (viendoRecientes) { setAnuncio(`${opciones.length === 1 ? '1 producto usado' : `${opciones.length} productos usados`} hace poco. Use las flechas para elegir.`); return; }
    if (!alDia || confirmado) return;
    if (resultados.length === 0) { setAnuncio(`No encontramos productos con «${escrito}».`); return; }
    const cuantos = (datos?.hayMas ? 'Más de ' : '') + (resultados.length === 1 && !datos?.hayMas ? '1 producto' : `${resultados.length} productos`);
    setAnuncio((datos?.quisoDecir ? `No encontramos «${escrito}». ¿Quiso decir «${datos.quisoDecir}»? ` : '') + `${cuantos}. Use las flechas para elegir.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto, viendoRecientes, alDia, consulta, confirmado === null]);

  // Al salir del campo la lista se cierra un poco después (para que alcance a tocarse una opción). Si se vuelve al
  // campo antes, ese cierre pendiente se cancela: si no, cerraría la lista recién abierta.
  const cierrePendiente = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelarCierre = () => { clearTimeout(cierrePendiente.current); cierrePendiente.current = undefined; };
  useEffect(() => cancelarCierre, []);

  function abrir() {
    cancelarCierre();
    setRecientes(leerRecientes(usuario));
    setAbierto(true);
  }

  function elegir(p: OpcionProducto) {
    setElegido(p);
    alCambiar(p.codigo);
    setAbierto(false);
    setActivo(-1);
    setAviso('');
    setAnuncio(`Elegido: ${p.nombre}.`);
  }

  /** Cambia lo que escribió un lector por el código del producto (o envía si ya era el código). */
  async function resolverLector(entrada: HTMLInputElement) {
    try {
      const p = await identificar(escrito);
      if (!p.activo && !inactivos) { setAviso(`El producto ${p.codigo} está inactivo y no se puede usar. Pida a un administrador que lo active de nuevo.`); return; }
      setElegido(p);
      setAviso('');
      if (p.codigo.toUpperCase() !== codigoEscrito) { alCambiar(p.codigo); return; }
      entrada.form?.requestSubmit();
    } catch (e) {
      setAviso(textoError(e));
    }
  }

  // La lista puede ser más ancha que el campo (computador): si no cabe hacia la derecha, se alinea al borde derecho
  const marco = useRef<HTMLDivElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const [aLaDerecha, setALaDerecha] = useState(false);
  useLayoutEffect(() => {
    if (!visible || !marco.current || !lista.current) return;
    const izquierda = marco.current.getBoundingClientRect().left;
    setALaDerecha(izquierda + lista.current.offsetWidth > document.documentElement.clientWidth - 8);
  }, [visible]);

  const idElegido = `${id}-elegido`;
  const idAviso = `${id}-lector`;
  const descripcion = [describidoPor ?? '', confirmado ? idElegido : '', aviso ? idAviso : ''].filter(Boolean).join(' ') || undefined;

  let encabezado = '';
  if (viendoRecientes) encabezado = 'Usados hace poco';
  else if (datos?.quisoDecir) encabezado = `No encontramos «${escrito}». ¿Quiso decir «${datos.quisoDecir}»?`;

  return (
    <div ref={marco} className={'selector-producto' + (escaner ? ' con-escaner' : '')}>
      <input id={id} ref={campo} value={valor} autoComplete="off" spellCheck={false} required={obligatorio} maxLength={200}
        role="combobox" aria-expanded={visible && opciones.length > 0} aria-controls={idLista} aria-autocomplete="list"
        aria-activedescendant={visible && activo >= 0 && activo < opciones.length ? `${idLista}-${activo}` : undefined}
        aria-describedby={descripcion}
        placeholder="Escriba parte del nombre o del código"
        onChange={(e) => { alCambiar(e.target.value); abrir(); setActivo(-1); setAviso(''); }}
        onFocus={() => { cancelarCierre(); if (!confirmado) abrir(); }}
        onClick={() => { if (!confirmado) abrir(); }}
        onBlur={() => { cancelarCierre(); cierrePendiente.current = setTimeout(() => setAbierto(false), 150); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!visible) { abrir(); setActivo(0); return; }
            setActivo((a) => (e.key === 'ArrowDown' ? Math.min(a + 1, opciones.length - 1) : Math.max(a - 1, 0)));
            return;
          }
          if (e.key === 'Escape' && visible) { e.preventDefault(); setAbierto(false); setActivo(-1); return; }
          if (e.key !== 'Enter') return;
          if (visible && activo >= 0 && activo < opciones.length) { e.preventDefault(); elegir(opciones[activo]); return; }
          if (confirmado) return; // el formulario se envía con el producto confirmado
          if (pareceEscaneado(escrito)) {
            if (lector === 'resolver') { e.preventDefault(); void resolverLector(e.currentTarget); }
            return; // lector="enviar": el servidor identifica lo leído
          }
          // Escribió un nombre: Enter elige si hay un solo producto, o marca el primero de la lista
          if (escrito && alDia && resultados.length > 0) {
            e.preventDefault();
            if (resultados.length === 1) elegir(resultados[0]);
            else { setAbierto(true); setActivo(0); }
          }
        }} />
      {escaner && (
        <BotonEscanear texto="" etiqueta="Escanear el producto con la cámara" clase="boton boton-secundario boton-icono boton-escanear" aceptarInactivos={inactivos}
          alProducto={(p) => { elegir(p); }} />
      )}
      {visible && (
        <div ref={lista} className={'selector-lista' + (aLaDerecha ? ' a-la-derecha' : '')}>
          {encabezado && <p className="selector-encabezado" id={`${idLista}-titulo`}>{encabezado}</p>}
          {opciones.length > 0 && (
            <ul id={idLista} role="listbox" aria-label={viendoRecientes ? 'Productos usados hace poco' : 'Productos que coinciden'}>
              {opciones.map((p, i) => (
                <li key={p.codigo} id={`${idLista}-${i}`} role="option" aria-selected={i === activo}
                  className={'selector-opcion' + (i === activo ? ' activa' : '') + (p.activo === false ? ' inactiva' : '')}
                  onMouseDown={(e) => { e.preventDefault(); elegir(p); }}>
                  <span className="selector-nombre"><Resaltado texto={p.nombre} buscado={viendoRecientes ? '' : buscado} /></span>
                  <span className="selector-detalle">
                    <span className="selector-codigo"><Resaltado texto={p.codigo} buscado={viendoRecientes ? '' : buscado} /></span>
                    <span>{p.unidad}</span><span>{p.grupo}</span>
                    {p.activo === false && <span className="etiqueta-estado estado-inactivo">Inactivo</span>}
                  </span>
                  {p.cantidad !== undefined && <span className={'selector-stock' + (p.cantidad > 0 ? '' : ' sin-stock')}>{p.cantidad > 0 ? `Hay ${fmtNum(p.cantidad)}` : 'No hay'}</span>}
                </li>
              ))}
            </ul>
          )}
          {sinResultados && <p className="selector-vacio">No encontramos productos con «{escrito}». Revise lo que escribió o pruebe con otra palabra.</p>}
          {!viendoRecientes && datos?.hayMas && <p className="selector-pie">Hay más productos. Escriba otra palabra para ver menos.</p>}
        </div>
      )}
      <span className="solo-lectores" role="status" aria-live="polite">{anuncio}</span>
      {confirmado && (
        <p id={idElegido} className="selector-elegido">
          <span className="selector-elegido-nombre">{confirmado.nombre}</span>
          <span>{confirmado.unidad}</span>
          {confirmado.cantidad !== undefined && <span>{textoStock(confirmado.cantidad, confirmado.unidad, datos?.bodega)}</span>}
          {confirmado.activo === false && <span className="etiqueta-estado estado-inactivo">Inactivo</span>}
        </p>
      )}
      {aviso && <small id={idAviso} className="selector-aviso" role="status">{aviso}</small>}
    </div>
  );
}
