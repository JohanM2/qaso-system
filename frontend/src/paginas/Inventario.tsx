// Inventario: stock actual con filtros, alertas, inactivos, descarga para Excel (CSV) y acciones por producto.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { conConsulta, descargarDeApi } from '../api/cliente';
import { useStock } from '../api/consultas';
import { guardarPreferencias } from '../ayuda/primeros_pasos';
import { BarraLista, CajaBuscar, useFiltrosDireccion } from '../busqueda/Filtros';
import { useAvisos } from '../componentes/Avisos';
import { coincideOpcion } from '../componentes/SelectorBusqueda';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Pagina } from '../componentes/Pagina';
import { TablaProductos } from '../producto/TablaProductos';
import { useSesion } from '../sesion/Sesion';
import { enAlerta } from '../util/formato';
import { TODAS, useBodega } from '../bodega/BodegaActual';

export function Inventario() {
  const { bodega, nombre } = useBodega();
  const stock = useStock(bodega);
  const { puede, sesion } = useSesion();
  const avisar = useAvisos();
  const [parametros, setParametros] = useSearchParams();
  const soloAlertas = parametros.get('vista') === 'alertas';
  const [inactivos, setInactivos] = useState(false);
  // La misma caja «Buscar» de las demás listas; las palabras en cualquier orden y sin tildes
  const { filtros: fl, cambiar, quitar } = useFiltrosDireccion({ texto: '' });
  const filtro = fl.texto;

  // Abrir el inventario es el último de los primeros pasos
  useEffect(() => { if (sesion) guardarPreferencias(sesion.usuario, { inventarioVisto: true }); }, [sesion]);

  const todos = stock.data ?? [];
  const activos = todos.filter((p) => p.activo);
  let visibles = soloAlertas ? activos.filter(enAlerta) : inactivos ? todos : activos;
  const f = filtro.trim();
  if (f) visibles = visibles.filter((p) => coincideOpcion({ valor: p.codigo, texto: p.nombre, detalle: [p.codigo, p.grupo, p.codigoBarras ?? ''].join(' ') }, f));
  /** Cambia la vista (?vista=alertas) sin perder lo escrito en «Buscar». */
  const verAlertas = (si: boolean) => setParametros((p) => { const n = new URLSearchParams(p); if (si) n.set('vista', 'alertas'); else n.delete('vista'); return n; });

  async function descargar() {
    try { avisar(`Archivo descargado: ${await descargarDeApi(conConsulta('/stock/exportacion', { bodega }), 'Inventario.csv')}`); }
    catch (e) { avisar(textoError(e), 'error'); }
  }

  const mostrarTotal = bodega !== TODAS && todos.some((p) => (p.total ?? p.cantidad) !== p.cantidad);
  const mostrarTransito = todos.some((p) => (p.enTransito ?? 0) > 0);
  const mostrarPorRecibir = todos.some((p) => (p.porRecibir ?? 0) > 0);
  const puedeCrear = puede('ADMIN', 'BODEGA');

  let vacio = '';
  if (todos.length === 0) vacio = puedeCrear ? 'Todavía no hay productos. Cree el primero para empezar a llevar el inventario.'
    : 'Todavía no hay productos. Cuando un administrador los registre, aparecerán aquí.';
  else if (soloAlertas && visibles.length === 0 && !f) vacio = 'Ningún producto está sin stock ni con stock bajo.';
  else if (visibles.length === 0 && f) vacio = `Ningún producto coincide con «${filtro.trim()}». Revise cómo lo escribió o busque con otra palabra.`;
  else if (visibles.length === 0) vacio = 'No hay productos activos. Marque «Mostrar inactivos» para ver los demás.';

  return (
    <Pagina titulo="Inventario" guia="inventario"
      descripcion={`El [[stock|stock]] de hoy de cada producto en ${nombre}. El estado (normal, bajo o sin stock) suma todas las bodegas.`}>
      <Bloque>
        <BarraLista hayFiltros={f !== ''} alQuitar={quitar}
          buscar={<CajaBuscar id="filtro-inventario" valor={filtro} alCambiar={(texto) => cambiar({ texto })} ejemplo="Nombre, código, grupo o código de barras"
            queBusca="Busca por el nombre, el código, el grupo o el código de barras del producto." />}
          visibles={<>
            <button type="button" className={'boton ' + (soloAlertas ? 'boton-aviso' : 'boton-secundario')} aria-pressed={soloAlertas}
              onClick={() => verAlertas(!soloAlertas)}>Solo alertas</button>
            <label className="casilla casilla-barra">
              <input type="checkbox" checked={inactivos} onChange={(e) => setInactivos(e.target.checked)} disabled={soloAlertas} />
              Mostrar inactivos
            </label>
          </>} />
        <div className="barra-herramientas">
          <button type="button" className="boton boton-secundario" onClick={() => { verAlertas(false); void stock.refetch(); }}>Actualizar stock</button>
          {puedeCrear && <button type="button" className="boton boton-secundario" onClick={() => void descargar()}>Descargar para Excel</button>}
        </div>
        {stock.isPending ? <Cargando texto="Cargando inventario…" /> : stock.isError ? <Mensaje tipo="error">{textoError(stock.error)}</Mensaje> : vacio ? (
          <Mensaje tipo={soloAlertas ? 'exito' : todos.length === 0 ? 'info' : 'aviso'}
            accion={todos.length === 0 && puedeCrear ? (
              <span className="acciones-mensaje">
                <Link to="/productos/nuevo" className="boton boton-chico boton-principal">Crear producto</Link>
                {puede('ADMIN') && <Link to="/productos/importar" className="boton boton-chico boton-secundario">Importar desde Excel</Link>}
              </span>
            ) : undefined}>
            {vacio}
          </Mensaje>
        ) : (
          <>
            <p className="texto-ayuda" aria-live="polite">
              {visibles.length} {visibles.length === 1 ? 'producto' : 'productos'}{soloAlertas ? ' en alerta' : ''}.
            </p>
            <TablaProductos productos={visibles} titulo={soloAlertas ? 'Productos en alerta' : 'Stock actual'} mostrarTotal={mostrarTotal} mostrarTransito={mostrarTransito} mostrarPorRecibir={mostrarPorRecibir} />
          </>
        )}
      </Bloque>
    </Pagina>
  );
}
