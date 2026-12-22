// «Buscar en QASO», el buscador general. Se abre desde el menú, desde la barra
// del celular (la lupa) o con Ctrl+K, en cualquier pantalla. Encuentra, en grupos: documentos por su número, productos
// (con su stock y lo que se puede hacer con ellos), proveedores, usuarios (solo ADMIN), pantallas y términos del
// glosario. El operador de la plataforma encuentra empresas y sus pantallas.
// Los datos los busca el servidor (GET /api/busqueda, siempre de la empresa del usuario y según su rol); las pantallas y
// la ayuda se buscan aquí, en el navegador (pantallas.ts).
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as EventoTecla, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { api } from '../api/cliente';
import type { ProductoStock, Rol } from '../api/tipos';
import { Mensaje, textoError } from '../componentes/Mensaje';
import { Resaltado, textoStock } from '../componentes/SelectorProducto';
import { useAbrirAccion } from '../producto/AccionesProducto';
import { ESTADOS_ORDEN, ESTADOS_TRASLADO, ROLES } from '../util/formato';
import { buscarPantallas, buscarTerminos } from './pantallas';

// ---------- Lo que responde el servidor ----------

export interface ProductoEncontrado {
  codigo: string; codigoBarras: string; nombre: string; unidad: string; grupo: string; stockMin: number; activo: boolean; cantidad: number;
}
export type TipoDocumento = 'ORDEN' | 'RECEPCION' | 'TRASLADO' | 'CONTEO';
export interface DocumentoEncontrado { tipo: TipoDocumento; numero: string; estado: string; fecha: string; detalle: string; documentoProveedor?: string }
export interface ProveedorEncontrado { id: number; nombre: string; nit: string; contacto: string; activo: boolean }
export interface UsuarioEncontrado { usuario: string; nombre: string; rol: Rol; activo: boolean }
export interface EmpresaEncontrada { id: number; nombre: string; nit: string; activo: boolean }

export interface RespuestaBusqueda {
  productos: ProductoEncontrado[]; hayMasProductos: boolean; quisoDecir: string | null; bodega?: { codigo: string; nombre: string };
  documentos: DocumentoEncontrado[]; proveedores: ProveedorEncontrado[]; hayMasProveedores: boolean;
  usuarios?: UsuarioEncontrado[]; hayMasUsuarios?: boolean;
}
export interface RespuestaPlataforma { empresas: EmpresaEncontrada[]; hayMasEmpresas: boolean }

// ---------- Textos ----------

const NOMBRE_DOCUMENTO: Record<TipoDocumento, string> = { ORDEN: 'Orden de compra', RECEPCION: 'Recepción', TRASLADO: 'Traslado', CONTEO: 'Conteo físico' };
const ESTADOS_CONTEO: Record<string, string> = { ABIERTO: 'Abierto', APLICADO: 'Aplicado', ANULADO: 'Anulado' };
const estadoDocumento = (d: DocumentoEncontrado) =>
  d.tipo === 'ORDEN' ? ESTADOS_ORDEN[d.estado as keyof typeof ESTADOS_ORDEN] ?? d.estado
    : d.tipo === 'TRASLADO' ? ESTADOS_TRASLADO[d.estado] ?? d.estado
      : d.tipo === 'CONTEO' ? ESTADOS_CONTEO[d.estado] ?? d.estado : 'Recibida';

/** Dónde se abre cada documento. Las ventanas de detalle ponen el foco ellas mismas (focoPropio). */
function rutaDocumento(d: DocumentoEncontrado): { ruta: string; focoPropio: boolean } {
  const n = encodeURIComponent(d.numero);
  switch (d.tipo) {
    case 'ORDEN': return { ruta: `/compras?orden=${n}`, focoPropio: true };
    case 'RECEPCION': return { ruta: `/recepciones?recepcion=${n}`, focoPropio: true };
    case 'TRASLADO': return { ruta: `/traslados?traslado=${n}`, focoPropio: true };
    default: return { ruta: `/conteos?conteo=${n}`, focoPropio: false };
  }
}

/** «2 productos, 1 documento y 3 pantallas». */
export function textoCantidades(partes: [number, string, string][]): string {
  const t = partes.filter(([n]) => n > 0).map(([n, uno, varios]) => `${n} ${n === 1 ? uno : varios}`);
  return t.length <= 1 ? t.join('') : `${t.slice(0, -1).join(', ')} y ${t[t.length - 1]}`;
}

/** Se busca en el servidor desde 2 letras, o con un número (el de un documento). */
const seBuscaEnServidor = (t: string) => t.length >= 2 || /^\d+$/.test(t);

const ESPERA_MS = 200;

// ---------- El buscador ----------

interface Props {
  rol: Rol;
  /** Bodega de trabajo: el stock de los productos se muestra en ella. */
  bodega?: string;
  /** ¿Puede registrar entradas y salidas en la bodega de trabajo? */
  puedeRegistrar?: boolean;
  alCerrar(): void;
}

const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled])';

export function BuscadorGeneral({ rol, bodega, puedeRegistrar = false, alCerrar }: Props) {
  const plataforma = rol === 'PLATAFORMA';
  const idTitulo = useId(), idAyuda = useId();
  const caja = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const resultados = useRef<HTMLDivElement>(null);
  const cerrar = useRef(alCerrar);
  cerrar.current = alCerrar;
  const navegar = useNavigate();
  const abrirAccion = useAbrirAccion();

  const [texto, setTexto] = useState('');
  const [consulta, setConsulta] = useState('');
  const [anuncio, setAnuncio] = useState('');
  const [enterPendiente, setEnterPendiente] = useState(false);
  const escrito = texto.trim();

  useEffect(() => {
    const t = setTimeout(() => setConsulta(escrito), ESPERA_MS);
    return () => clearTimeout(t);
  }, [escrito]);

  const habilitada = seBuscaEnServidor(consulta);
  const q = useQuery({
    queryKey: ['busqueda-general', plataforma ? 'plataforma' : bodega ?? '', consulta],
    queryFn: async () => plataforma
      ? await api.get<RespuestaPlataforma>('/plataforma/busqueda', { texto: consulta })
      : await api.get<RespuestaBusqueda>('/busqueda', { texto: consulta, bodega }),
    enabled: habilitada,
    placeholderData: keepPreviousData,
    staleTime: 15_000
  });
  // Los resultados del servidor que corresponden a lo que está escrito ahora (no los de antes, mientras llegan los nuevos)
  const alDia = consulta === escrito && (!habilitada || (q.isSuccess && !q.isPlaceholderData) || q.isError);
  // Mientras llegan los nuevos, se siguen viendo los resultados anteriores (con «Buscando…»)
  const datos = habilitada ? q.data : undefined;
  const empresa = !plataforma && datos && 'productos' in datos ? datos : null;
  const deLaPlataforma = plataforma && datos && 'empresas' in datos ? datos : null;
  const buscado = empresa?.quisoDecir ?? consulta;

  const pantallas = useMemo(() => buscarPantallas(escrito, rol), [escrito, rol]);
  const terminos = useMemo(() => buscarTerminos(escrito, rol), [escrito, rol]);

  // Al abrir: el foco va al campo, la página de atrás no se mueve y Ctrl+S no guarda lo de atrás
  useEffect(() => {
    const anterior = document.activeElement as HTMLElement | null;
    campo.current?.focus();
    document.body.classList.add('con-ventana');
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); cerrar.current(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); campo.current?.select(); campo.current?.focus(); return; }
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
      anterior?.focus?.({ preventScroll: true });
    };
  }, []);

  /** Cierra el buscador y después hace lo elegido (abrir una ventana o ir a otra pantalla). */
  const ir = (ruta: string, focoPropio = false) => { alCerrar(); navegar(ruta, focoPropio ? { state: { focoPropio: true } } : undefined); };
  const accion = (a: 'ver' | 'entrada' | 'salida', p: ProductoEncontrado) => {
    const producto: ProductoStock = { codigo: p.codigo, codigoBarras: p.codigoBarras, nombre: p.nombre, unidad: p.unidad, grupo: p.grupo,
      stockMin: p.stockMin, cantidad: p.cantidad, activo: p.activo };
    alCerrar();
    abrirAccion(a, producto);
  };
  const mueve = (rol === 'ADMIN' || rol === 'BODEGA') && puedeRegistrar;

  // ---------- Grupos de resultados ----------
  const documentos = empresa?.documentos ?? [];
  const productos = empresa?.productos ?? [];
  const proveedores = empresa?.proveedores ?? [];
  const usuarios = empresa?.usuarios ?? [];
  const empresas = deLaPlataforma?.empresas ?? [];
  const total = documentos.length + productos.length + proveedores.length + usuarios.length + empresas.length + pantallas.length + terminos.length;

  // Lo que dice el lector de pantalla cuando llegan los resultados
  useEffect(() => {
    if (!escrito) { setAnuncio(''); return; }
    if (!alDia) return;
    if (q.isError && habilitada) { setAnuncio('No se pudo buscar. Intente de nuevo.'); return; }
    if (total === 0) { setAnuncio(`No encontramos nada con «${escrito}».`); return; }
    const cuantos = textoCantidades([
      [documentos.length, 'documento', 'documentos'], [productos.length, 'producto', 'productos'], [proveedores.length, 'proveedor', 'proveedores'],
      [usuarios.length, 'usuario', 'usuarios'], [empresas.length, 'empresa', 'empresas'], [pantallas.length, 'pantalla', 'pantallas'],
      [terminos.length, 'término de la ayuda', 'términos de la ayuda']
    ]);
    setAnuncio((empresa?.quisoDecir ? `No encontramos «${escrito}». ¿Quiso decir «${empresa.quisoDecir}»? ` : '') +
      `Encontramos ${cuantos}. Use las flechas para recorrerlos.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alDia, escrito, total, q.isError]);

  // Enter en el campo abre el primer resultado; si todavía no han llegado, lo abre apenas lleguen
  useEffect(() => {
    if (!enterPendiente || !alDia) return;
    setEnterPendiente(false);
    resultados.current?.querySelector<HTMLElement>('[data-resultado]')?.click();
  }, [enterPendiente, alDia]);
  useEffect(() => { setEnterPendiente(false); }, [escrito]);

  function teclaCampo(e: EventoTecla<HTMLInputElement>) {
    if (e.key === 'Enter') { e.preventDefault(); if (escrito) setEnterPendiente(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); resultados.current?.querySelector<HTMLElement>('[data-resultado]')?.focus(); }
  }
  /** Flechas arriba y abajo para recorrer los resultados (Tab también sirve). */
  function teclaResultados(e: EventoTecla<HTMLDivElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const lista = [...(resultados.current?.querySelectorAll<HTMLElement>('[data-resultado]') ?? [])];
    const i = lista.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === 'Home') lista[0]?.focus();
    else if (e.key === 'End') lista[lista.length - 1]?.focus();
    else if (e.key === 'ArrowDown') lista[Math.min(i + 1, lista.length - 1)]?.focus();
    else if (i === 0) campo.current?.focus();
    else lista[i - 1]?.focus();
  }

  const grupo = (id: string, titulo: string, contenido: ReactNode, pie?: ReactNode) => (
    <section className="buscador-grupo" aria-labelledby={`${idTitulo}-${id}`}>
      <h3 id={`${idTitulo}-${id}`} className="buscador-grupo-titulo">{titulo}</h3>
      <ul className="buscador-lista">{contenido}</ul>
      {pie && <p className="buscador-pie">{pie}</p>}
    </section>
  );

  let cuerpo: ReactNode;
  if (!escrito) {
    cuerpo = (
      <div className="buscador-inicio">
        <p>Escriba lo que busca. Por ejemplo:</p>
        <ul>
          {plataforma ? (
            <>
              <li>Una empresa: su nombre o su NIT.</li>
              <li>Lo que quiere hacer: «crear una empresa», «copia de seguridad», «cambiar mi contraseña».</li>
            </>
          ) : (
            <>
              <li>Un producto: su nombre o su código, por ejemplo «guantes».</li>
              <li>Un documento por su número: «oc 12», «R-3» o solo «12».</li>
              <li>Un proveedor: su nombre o su NIT.</li>
              <li>Lo que quiere hacer: {rol === 'CONSULTA' ? '«ver el inventario», «stock bajo»' : '«vender», «pedir mercancía», «contar el inventario»'} o «cambiar mi contraseña».</li>
            </>
          )}
        </ul>
      </div>
    );
  } else if (alDia && total === 0) {
    cuerpo = q.isError && habilitada
      ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje>
      : (
        <Mensaje tipo="info">
          No encontramos nada con «{escrito}». {!seBuscaEnServidor(escrito) ? 'Escriba al menos 2 letras.'
            : plataforma ? 'Revise cómo lo escribió o busque la empresa por su NIT.'
              : 'Revise cómo lo escribió, escriba menos palabras o pruebe con el código del producto o el número del documento.'}
        </Mensaje>
      );
  } else {
    cuerpo = (
      <>
        {documentos.length > 0 && grupo('documentos', 'Documentos', documentos.map((d) => {
          const destino = rutaDocumento(d);
          return (
            <li key={d.tipo + d.numero} className="buscador-item" data-documento={d.numero}>
              <button type="button" className="buscador-opcion" data-resultado onClick={() => ir(destino.ruta, destino.focoPropio)}>
                <span className="buscador-nombre">{NOMBRE_DOCUMENTO[d.tipo]} {d.numero}</span>
                <span className="buscador-detalle">
                  <span>{estadoDocumento(d)}</span><span>{d.fecha}</span><span>{d.detalle}</span>
                  {d.documentoProveedor && <span>Factura o remisión {d.documentoProveedor}</span>}
                </span>
              </button>
            </li>
          );
        }))}

        {productos.length > 0 && grupo('productos', 'Productos', productos.map((p) => {
          const idNombre = `${idTitulo}-p-${p.codigo}`;
          return (
            <li key={p.codigo} className={'buscador-item buscador-con-acciones' + (p.activo ? '' : ' inactivo')} data-producto={p.codigo}>
              <div className="buscador-datos">
                <span className="buscador-nombre" id={idNombre}><Resaltado texto={p.nombre} buscado={buscado} /></span>
                <span className="buscador-detalle">
                  <span className="buscador-codigo"><Resaltado texto={p.codigo} buscado={buscado} /></span>
                  <span>{p.grupo}</span>
                  {p.activo
                    ? <span className={p.cantidad > 0 ? 'buscador-stock' : 'buscador-stock sin-stock'}>{textoStock(p.cantidad, p.unidad, empresa?.bodega)}</span>
                    : <span className="buscador-inactivo">Inactivo</span>}
                </span>
              </div>
              <div className="buscador-acciones">
                <button type="button" className="boton boton-chico boton-secundario" data-resultado aria-describedby={idNombre} onClick={() => accion('ver', p)}>Ver ficha</button>
                {mueve && p.activo && <button type="button" className="boton boton-chico boton-entrada" data-resultado aria-describedby={idNombre}
                  onClick={() => accion('entrada', p)}>+ Entrada</button>}
                {mueve && p.activo && <button type="button" className="boton boton-chico boton-salida" data-resultado aria-describedby={idNombre}
                  onClick={() => accion('salida', p)}>− Salida</button>}
                <button type="button" className="boton boton-chico boton-secundario" data-resultado aria-describedby={idNombre}
                  onClick={() => ir(`/kardex?codigo=${encodeURIComponent(p.codigo)}`)}>Kardex</button>
              </div>
            </li>
          );
        }), (empresa?.quisoDecir ? `No encontramos «${escrito}»: le mostramos lo que hay con «${empresa.quisoDecir}». ` : '') +
          (empresa?.hayMasProductos ? 'Hay más productos: escriba una palabra más para encontrar el suyo.' : ''))}

        {proveedores.length > 0 && grupo('proveedores', 'Proveedores', proveedores.map((p) => {
          const idNombre = `${idTitulo}-pr-${p.id}`;
          return (
            <li key={p.id} className={'buscador-item buscador-con-acciones' + (p.activo ? '' : ' inactivo')} data-proveedor={p.nombre}>
              <div className="buscador-datos">
                <span className="buscador-nombre" id={idNombre}><Resaltado texto={p.nombre} buscado={consulta} /></span>
                <span className="buscador-detalle">
                  {p.nit && <span>NIT {p.nit}</span>}{p.contacto && <span>{p.contacto}</span>}
                  {!p.activo && <span className="buscador-inactivo">Inactivo</span>}
                </span>
              </div>
              <div className="buscador-acciones">
                <button type="button" className="boton boton-chico boton-secundario" data-resultado aria-describedby={idNombre}
                  onClick={() => ir(`/proveedores?texto=${encodeURIComponent(p.nombre)}`)}>Ver sus datos</button>
                <button type="button" className="boton boton-chico boton-secundario" data-resultado aria-describedby={idNombre}
                  onClick={() => ir(`/compras?proveedor=${p.id}`)}>Ver sus órdenes</button>
              </div>
            </li>
          );
        }), empresa?.hayMasProveedores ? 'Hay más proveedores: escriba una palabra más.' : undefined)}

        {usuarios.length > 0 && grupo('usuarios', 'Usuarios', usuarios.map((u) => (
          <li key={u.usuario} className={'buscador-item' + (u.activo ? '' : ' inactivo')} data-usuario={u.usuario}>
            <button type="button" className="buscador-opcion" data-resultado onClick={() => ir(`/usuarios?usuario=${encodeURIComponent(u.usuario)}`, true)}>
              <span className="buscador-nombre"><Resaltado texto={u.nombre} buscado={consulta} /></span>
              <span className="buscador-detalle">
                <span className="buscador-codigo"><Resaltado texto={u.usuario} buscado={consulta} /></span><span>{ROLES[u.rol] ?? u.rol}</span>
                {!u.activo && <span className="buscador-inactivo">Inactivo</span>}
              </span>
            </button>
          </li>
        )), empresa?.hayMasUsuarios ? 'Hay más usuarios: escriba una palabra más.' : undefined)}

        {empresas.length > 0 && grupo('empresas', 'Empresas', empresas.map((x) => (
          <li key={x.id} className={'buscador-item' + (x.activo ? '' : ' inactivo')} data-empresa={x.nombre}>
            <button type="button" className="buscador-opcion" data-resultado onClick={() => ir(`/?empresa=${x.id}`, true)}>
              <span className="buscador-nombre"><Resaltado texto={x.nombre} buscado={consulta} /></span>
              <span className="buscador-detalle">
                {x.nit && <span>NIT {x.nit}</span>}<span className={x.activo ? undefined : 'buscador-inactivo'}>{x.activo ? 'Activa' : 'Inactiva'}</span>
              </span>
            </button>
          </li>
        )), deLaPlataforma?.hayMasEmpresas ? 'Hay más empresas: escriba una palabra más.' : undefined)}

        {pantallas.length > 0 && grupo('pantallas', 'Pantallas', pantallas.map(({ destino }) => (
          <li key={destino.ruta} className="buscador-item" data-pantalla={destino.ruta}>
            <button type="button" className="buscador-opcion" data-resultado onClick={() => ir(destino.ruta)}>
              <span className="buscador-nombre">{destino.titulo}</span>
              <span className="buscador-detalle"><span>{destino.accion}</span></span>
            </button>
          </li>
        )))}

        {terminos.length > 0 && grupo('ayuda', 'Ayuda', terminos.map((t) => (
          <li key={t.id} className="buscador-item" data-termino={t.id}>
            <button type="button" className="buscador-opcion" data-resultado onClick={() => ir(`/ayuda#${t.id}`)}>
              <span className="buscador-nombre">{t.termino}</span>
              <span className="buscador-detalle"><span>{t.definicion}</span></span>
            </button>
          </li>
        )))}

        {!alDia && <p className="buscador-buscando">Buscando…</p>}
      </>
    );
  }

  return createPortal(
    <div className="ventana-fondo buscador-fondo" onMouseDown={(e) => { if (e.target === e.currentTarget) alCerrar(); }}>
      <div ref={caja} className="ventana buscador" role="dialog" aria-modal="true" aria-labelledby={idTitulo}>
        <div className="buscador-cabecera">
          <h2 id={idTitulo} className="buscador-titulo"><label htmlFor={`${idTitulo}-campo`}>Buscar en QASO</label></h2>
          <button type="button" className="ventana-cerrar" onClick={alCerrar} aria-label="Cerrar">×</button>
          <div className="buscador-campo">
            <span className="lupa" aria-hidden="true" />
            <input ref={campo} id={`${idTitulo}-campo`} type="search" value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={teclaCampo}
              maxLength={200} autoComplete="off" spellCheck={false} enterKeyHint="search" aria-describedby={idAyuda}
              placeholder={plataforma ? 'Empresa o lo que quiere hacer' : 'Producto, número, proveedor o lo que quiere hacer'} />
          </div>
          <p id={idAyuda} className="buscador-ayuda">Enter abre el primero. Con las flechas recorre la lista y con Escape cierra.</p>
        </div>
        <div ref={resultados} className="buscador-resultados" onKeyDown={teclaResultados}>{cuerpo}</div>
        <span className="solo-lectores" role="status" aria-live="polite">{anuncio}</span>
      </div>
    </div>,
    document.body
  );
}
