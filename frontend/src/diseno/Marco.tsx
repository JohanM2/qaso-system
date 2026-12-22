// Marco de la aplicación: menú lateral (en el celular, desplegable), datos del usuario y contenido.
// Los usuarios de una empresa ven su empresa y su menú; el operador de la plataforma (rol
// PLATAFORMA) tiene un menú propio, sin bodega de trabajo ni alertas de inventario.
// «Buscar en QASO» en el menú, la lupa en la barra del celular y Ctrl+K.
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import type { Rol } from '../api/tipos';
import { useResumen } from '../api/consultas';
import { ROLES } from '../util/formato';
import { useSesion } from '../sesion/Sesion';
import { SelectorBodega, useBodega } from '../bodega/BodegaActual';
import { BuscadorGeneral } from '../busqueda/BuscadorGeneral';

export interface EntradaMenu { ruta: string; texto: string; roles?: Rol[]; alertas?: boolean }

export const MENU: EntradaMenu[] = [
  { ruta: '/', texto: 'Panel' },
  { ruta: '/productos/nuevo', texto: 'Nuevo producto', roles: ['ADMIN', 'BODEGA'] },
  { ruta: '/productos/importar', texto: 'Importar productos', roles: ['ADMIN'] },
  { ruta: '/movimientos', texto: 'Movimientos', roles: ['ADMIN', 'BODEGA'] },
  { ruta: '/inventario', texto: 'Inventario', alertas: true },
  { ruta: '/reportes', texto: 'Reportes' },
  { ruta: '/kardex', texto: 'Kardex' },
  { ruta: '/buscar', texto: 'Buscar' },
  { ruta: '/traslados', texto: 'Traslados' },
  { ruta: '/pedido-sugerido', texto: 'Pedido sugerido' },
  { ruta: '/compras', texto: 'Órdenes de compra' },
  { ruta: '/recepciones', texto: 'Recepciones' },
  { ruta: '/proveedores', texto: 'Proveedores' },
  { ruta: '/conteos', texto: 'Conteo físico' },
  { ruta: '/etiquetas', texto: 'Etiquetas', roles: ['ADMIN', 'BODEGA'] },
  { ruta: '/bodegas', texto: 'Bodegas', roles: ['ADMIN'] },
  { ruta: '/usuarios', texto: 'Usuarios', roles: ['ADMIN'] },
  { ruta: '/empresa', texto: 'Mi empresa', roles: ['ADMIN'] },
  { ruta: '/auditoria', texto: 'Auditoría', roles: ['ADMIN'] },
  { ruta: '/configuracion', texto: 'Configuración', roles: ['ADMIN'] },
  { ruta: '/ayuda', texto: 'Ayuda' }
];

/** Menú del operador de la plataforma. */
export const MENU_PLATAFORMA: EntradaMenu[] = [
  { ruta: '/', texto: 'Empresas' },
  { ruta: '/auditoria', texto: 'Auditoría' },
  { ruta: '/respaldos', texto: 'Respaldos' }
];

interface PropsBase {
  menu: EntradaMenu[];
  /** Texto bajo la marca: el nombre de la empresa, o "Plataforma". */
  subtitulo: string;
  /** Lo que va debajo del usuario (el selector de bodega de las empresas). */
  extra?: ReactNode;
  /** Número para el contador de la entrada con «alertas». */
  alertas?: number;
  /** Bodega de trabajo y si puede registrar en ella: el buscador muestra ese stock y esas acciones. */
  bodega?: string;
  puedeRegistrar?: boolean;
}

function MarcoBase({ menu, subtitulo, extra, alertas = 0, bodega, puedeRegistrar }: PropsBase) {
  const { sesion, salir } = useSesion();
  const [abierto, setAbierto] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const ubicacion = useLocation();

  // Al cambiar de pantalla se cierra el menú del celular y el foco va al título (lectores de pantalla).
  // Si la dirección apunta a un lugar de la pantalla (/ayuda#bodega), el foco lo pone esa pantalla.
  // Parte B: también si el buscador abrió un documento o una fila (focoPropio), o si hay una ventana abierta.
  useEffect(() => {
    setAbierto(false);
    if (ubicacion.hash || (ubicacion.state as { focoPropio?: boolean } | null)?.focoPropio) return;
    requestAnimationFrame(() => {
      if (document.body.classList.contains('con-ventana')) return;
      document.getElementById('titulo-pagina')?.focus({ preventScroll: true });
    });
  }, [ubicacion.pathname]);

  // Ctrl+K (o Cmd+K) abre el buscador en cualquier pantalla, salvo si hay otra ventana abierta
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 'k') return;
      if (buscando || document.body.classList.contains('con-ventana')) return;
      e.preventDefault();
      setAbierto(false);
      setBuscando(true);
    };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [buscando]);

  // En el celular: al abrir el menú el foco entra en él, y Escape lo cierra
  useEffect(() => {
    if (!abierto) return;
    document.querySelector<HTMLElement>('#menu-principal a, #menu-principal button')?.focus();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setAbierto(false); document.querySelector<HTMLElement>('.boton-menu')?.focus(); }
    };
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [abierto]);

  if (!sesion) return null;
  const visibles = menu.filter((m) => !m.roles || m.roles.includes(sesion.rol));

  return (
    <div className={'marco' + (abierto ? ' menu-abierto' : '')}>
      <a href="#contenido" className="saltar">Saltar al contenido</a>
      <header className="barra-movil">
        <button type="button" className="boton-menu" aria-expanded={abierto} aria-controls="menu-principal" onClick={() => setAbierto(!abierto)}>
          <span className="boton-menu-icono" aria-hidden="true" />
          Menú
        </button>
        <span className="barra-movil-marca">QASO SYSTEM</span>
        <button type="button" className="boton-buscar-movil" aria-haspopup="dialog" onClick={() => setBuscando(true)}>
          <span className="lupa" aria-hidden="true" />
          Buscar
        </button>
      </header>

      <nav id="menu-principal" className="menu" aria-label="Principal">
        <div className="menu-marca">
          <span className="menu-marca-franja" aria-hidden="true" />
          QASO SYSTEM
          <span className="menu-empresa" id="menu-empresa">{subtitulo}</span>
        </div>
        <div className="menu-usuario">
          <div className="menu-usuario-nombre">{sesion.nombre}</div>
          <div className="menu-usuario-rol">{ROLES[sesion.rol]}</div>
          <div className="menu-usuario-acciones">
            <NavLink to="/cuenta" className="menu-mini">Mi cuenta</NavLink>
            <button type="button" className="menu-mini" onClick={() => void salir()}>Salir</button>
          </div>
          {extra}
        </div>
        <button type="button" className="menu-buscar" aria-haspopup="dialog" aria-keyshortcuts="Control+K" onClick={() => setBuscando(true)}>
          <span className="lupa" aria-hidden="true" />
          <span className="menu-buscar-texto">Buscar en QASO</span>
          <kbd className="menu-buscar-atajo" aria-hidden="true">Ctrl K</kbd>
        </button>
        <ul className="menu-lista">
          {visibles.map((m) => (
            <li key={m.ruta}>
              <NavLink to={m.ruta} end={m.ruta === '/'} className="menu-enlace" data-menu={m.ruta}>
                <span>{m.texto}</span>
                {m.alertas && alertas > 0 && (
                  <span className="menu-contador" title={`${alertas === 1 ? '1 producto' : `${alertas} productos`} sin stock o con stock bajo`}>
                    {alertas > 99 ? '99+' : alertas}
                    <span className="solo-lectores"> productos en alerta</span>
                  </span>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {abierto && <div className="menu-velo" onClick={() => setAbierto(false)} aria-hidden="true" />}

      <main id="contenido" className="contenido">
        <Outlet />
      </main>
      {buscando && <BuscadorGeneral rol={sesion.rol} bodega={bodega} puedeRegistrar={puedeRegistrar} alCerrar={() => setBuscando(false)} />}
    </div>
  );
}

/** Marco de los usuarios de una empresa: bodega de trabajo y alertas de inventario. */
export function Marco() {
  const { sesion } = useSesion();
  const { bodega, puedeRegistrar } = useBodega();
  const resumen = useResumen(bodega);
  const alertas = (resumen.data?.sinStock ?? 0) + (resumen.data?.stockBajo ?? 0);
  return <MarcoBase menu={MENU} subtitulo={sesion?.empresa ?? ''} extra={<SelectorBodega />} alertas={alertas} bodega={bodega} puedeRegistrar={puedeRegistrar} />;
}

/** Marco del operador de la plataforma. */
export function MarcoPlataforma() {
  return <MarcoBase menu={MENU_PLATAFORMA} subtitulo="Plataforma" />;
}
