// Pedido sugerido: qué pedir a cada proveedor y cuánto, con el pronóstico de la demanda.
//
// Todos los roles lo consultan; los costos y valores solo los ve el ADMIN, y solo él
// ajusta las cantidades y crea las órdenes, que quedan en BORRADOR para revisarlas y enviarlas en Órdenes de compra.
// El nivel de servicio y los días de revisión se pueden probar aquí sin guardarlos; los de la empresa están en «Mi empresa».
import { useQueryClient } from '@tanstack/react-query';
import { Fragment, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, guardarArchivo } from '../api/cliente';
import { invalidarInventario, useBodegas, usePedidoSugerido, useProveedores } from '../api/consultas';
import type { GrupoPedido, LineaPedido, PedidoSugerido as Pedido } from '../api/tipos';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { SelectorBusqueda } from '../componentes/SelectorBusqueda';
import { useAbrirAccion } from '../producto/AccionesProducto';
import { Termino } from '../ayuda/Termino';
import { cantidadElegida, csvPedido, explicarLinea, pesosODash, textoEntrega } from '../prediccion/explicacion';
import { useSesion } from '../sesion/Sesion';
import { fechaIso, fechaLegible, fmtNum, fmtPesos } from '../util/formato';

type Ajustes = Record<string, string>;

function FilaPedido({ l, g, pedido, esAdmin, ajustes, cambiar }: {
  l: LineaPedido; g: GrupoPedido; pedido: Pedido; esAdmin: boolean; ajustes: Ajustes; cambiar(codigo: string, v: string): void;
}) {
  const [abierta, setAbierta] = useState(false);
  const abrir = useAbrirAccion();
  const verFicha = () => abrir('ver', { codigo: l.codigo, codigoBarras: '', nombre: l.nombre, unidad: l.unidad, grupo: l.grupo, stockMin: l.stockMinimo, cantidad: l.stock, activo: true, total: l.stock });
  const id = `explicacion-${l.codigo.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const columnas = esAdmin ? 9 : 7;
  return (
    <Fragment>
      <tr data-codigo={l.codigo} className={l.cantidad > 0 ? undefined : 'fila-sin-pedido'}>
        <th scope="row" data-etiqueta="Producto">
          <div>
            <button type="button" className="boton boton-chico boton-texto" onClick={verFicha} aria-label={`Ver ficha de ${l.codigo}`}>{l.codigo}</button>
            <div className="texto-celda">{l.nombre}</div>
            <div className="texto-ayuda texto-celda">{l.historiaCorta ? 'Historia corta' : l.nombreClase} · {l.nombreModelo}</div>
            {l.enBorrador > 0 && <div className="aviso-borrador">Ya hay {fmtNum(l.enBorrador)} en órdenes en borrador</div>}
          </div>
        </th>
        <td data-etiqueta="Pronóstico semanal" className="num">{fmtNum(l.pronosticoSemanal)}</td>
        <td data-etiqueta="Stock" className="num">{fmtNum(l.stock)}</td>
        <td data-etiqueta="Por llegar" className="num">{fmtNum(l.enTransito + l.porRecibir)}</td>
        <td data-etiqueta="Stock de seguridad" className="num"><span>{fmtNum(l.stockSeguridad)}{l.usaStockMinimo && <span className="texto-ayuda texto-celda bloque-celda">(mínimo)</span>}</span></td>
        <td data-etiqueta="Sugerido" className="num celda-sugerida"><span><strong>{fmtNum(l.cantidad)}</strong><span className="texto-ayuda">{l.unidad.toLowerCase()}</span></span></td>
        {esAdmin && (
          <>
            <td data-etiqueta="A pedir" className="num">
              <label className="solo-lectores" htmlFor={`cantidad-${l.codigo}`}>Cantidad a pedir de {l.codigo}</label>
              <input id={`cantidad-${l.codigo}`} className="input-cantidad" type="number" min={0} step="any" inputMode="decimal"
                value={ajustes[l.codigo] ?? String(l.cantidad)} onChange={(e) => cambiar(l.codigo, e.target.value)} disabled={!g.proveedor?.activo && g.proveedor !== null} />
            </td>
            <td data-etiqueta="Valor" className="num"><span>{fmtPesos(cantidadElegida(l, ajustes) * (l.costo ?? 0))}<span className="texto-ayuda texto-celda bloque-celda">{pesosODash(l.costo)} c/u</span></span></td>
          </>
        )}
        <td data-etiqueta="Detalle">
          <button type="button" className="boton boton-chico boton-texto" aria-expanded={abierta} aria-controls={id} onClick={() => setAbierta(!abierta)}
            aria-label={`Por qué ${fmtNum(l.cantidad)} de ${l.codigo}`}>¿Por qué?</button>
        </td>
      </tr>
      {abierta && (
        <tr className="fila-explicacion">
          <td colSpan={columnas} id={id}>
            <ol className="explicacion-pedido">
              {explicarLinea(l, pedido.parametros.nivelServicio, pedido.parametros.diasRevision, g.diasEntrega).map((t) => <li key={t}>{t}</li>)}
            </ol>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function GrupoProveedor({ g, pedido, esAdmin, ajustes, cambiar, crear, creando, elegido, elegir }: {
  g: GrupoPedido; pedido: Pedido; esAdmin: boolean; ajustes: Ajustes; cambiar(codigo: string, v: string): void;
  crear(grupos: GrupoPedido[]): void; creando: boolean; elegido: string; elegir(id: string): void;
}) {
  const proveedores = useProveedores({ activos: 'true' });
  const titulo = g.proveedor ? g.proveedor.nombre : 'Sin proveedor habitual';
  const aPedir = g.lineas.filter((l) => cantidadElegida(l, ajustes) > 0);
  const valor = g.lineas.reduce((s, l) => s + cantidadElegida(l, ajustes) * (l.costo ?? 0), 0);
  const idGrupo = 'grupo-' + (g.proveedor?.id ?? 'sin-proveedor');
  const puedeCrear = esAdmin && aPedir.length > 0 && (g.proveedor ? g.proveedor.activo : elegido !== '');
  return (
    <section className="bloque pedido-grupo" aria-labelledby={idGrupo + '-titulo'} id={idGrupo} data-grupo={titulo}>
      <header className="bloque-cabecera">
        <div>
          <h2 id={idGrupo + '-titulo'}>{titulo}{g.proveedor && !g.proveedor.activo && ' (inactivo)'}</h2>
          <p className="pedido-entrega">{textoEntrega(g)} · llegaría el {fechaLegible(g.fechaEsperada)}</p>
        </div>
        {esAdmin && (
          <div className="bloque-acciones">
            {!g.proveedor && (
              <Campo etiqueta="Proveedor para esta orden" id={idGrupo + '-proveedor'}>
                {/* Con más de 20 proveedores se elige escribiendo */}
                <SelectorBusqueda id={idGrupo + '-proveedor'} valor={elegido} alCambiar={elegir} textoVacio="Elija…" nombrePlural="proveedores" cargando={proveedores.isPending}
                  opciones={(proveedores.data ?? []).map((p) => ({ valor: String(p.id), texto: p.nombre }))} />
              </Campo>
            )}
            <button type="button" className="boton boton-principal boton-chico" disabled={!puedeCrear || creando} onClick={() => crear([g])}>
              Crear orden en borrador
            </button>
          </div>
        )}
      </header>
      <div className="bloque-cuerpo">
        {g.proveedor && !g.proveedor.activo && <Mensaje tipo="aviso">Este proveedor está inactivo: reactívelo o pida estos productos a otro.</Mensaje>}
        <div className="tabla-marco" role="region" aria-label={`Pedido sugerido para ${titulo}`} tabIndex={0}>
          <table className="tabla tabla-apilable tabla-pedido">
            <thead>
              <tr>
                <th scope="col" className="col-producto">Producto</th><th scope="col" className="num">Pronóstico semanal</th><th scope="col" className="num">Stock</th>
                <th scope="col" className="num"><abbr title="En camino entre bodegas y pedido a proveedores que aún no llega">Por llegar</abbr></th><th scope="col" className="num">Stock de seguridad</th><th scope="col" className="num">Sugerido</th>
                {esAdmin && <><th scope="col" className="num">A pedir</th><th scope="col" className="num">Valor</th></>}
                <th scope="col"><span className="solo-lectores">Detalle</span></th>
              </tr>
            </thead>
            <tbody>
              {g.lineas.map((l) => <FilaPedido key={l.codigo} l={l} g={g} pedido={pedido} esAdmin={esAdmin} ajustes={ajustes} cambiar={cambiar} />)}
            </tbody>
          </table>
        </div>
        {esAdmin && <p className="texto-ayuda">{aPedir.length} {aPedir.length === 1 ? 'producto' : 'productos'} a pedir · valor estimado {fmtPesos(valor)} (al último costo de compra).</p>}
      </div>
    </section>
  );
}

export function PedidoSugerido() {
  const { puede } = useSesion();
  const esAdmin = puede('ADMIN');
  const [params, setParams] = useSearchParams();
  const consulta: Record<string, string> = Object.fromEntries(['nivelServicio', 'diasRevision', 'todos'].flatMap((k) => (params.get(k) ? [[k, params.get(k)!]] : [])));
  const q = usePedidoSugerido(consulta);
  const bodegas = useBodegas(esAdmin);
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const [nivel, setNivel] = useState('');
  const [revision, setRevision] = useState('');
  const [ajustes, setAjustes] = useState<Ajustes>({});
  const [elegidos, setElegidos] = useState<Record<string, string>>({});
  const [bodega, setBodega] = useState('PRINCIPAL');
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState('');
  const [creadas, setCreadas] = useState<string[]>([]);
  const p = q.data;

  // Los campos muestran los parámetros con que se calculó (los de la empresa o los que se están probando)
  useEffect(() => {
    if (p) { setNivel(String(p.parametros.nivelServicio).replace('.', ',')); setRevision(String(p.parametros.diasRevision)); }
  }, [p?.parametros.nivelServicio, p?.parametros.diasRevision]);

  function recalcular(e: FormEvent) {
    e.preventDefault();
    const nuevo = new URLSearchParams(params);
    nuevo.set('nivelServicio', nivel.trim().replace(',', '.'));
    nuevo.set('diasRevision', revision.trim());
    setParams(nuevo);
  }

  function restablecer() {
    const nuevo = new URLSearchParams(params);
    nuevo.delete('nivelServicio');
    nuevo.delete('diasRevision');
    setParams(nuevo);
  }

  async function crear(grupos: GrupoPedido[]) {
    setError('');
    const ordenes = grupos.flatMap((g) => {
      const proveedor = g.proveedor?.id ?? Number(elegidos['sin-proveedor'] ?? 0);
      const lineas = g.lineas.map((l) => ({ codigo: l.codigo, cantidad: cantidadElegida(l, ajustes), costo: l.costo ?? 0 })).filter((l) => l.cantidad > 0);
      if (!proveedor || !lineas.length || (g.proveedor && !g.proveedor.activo)) return [];
      return [{ proveedor, diasEntrega: g.diasEntrega, lineas }];
    });
    if (!ordenes.length) { setError('No hay nada para pedir: ponga una cantidad mayor que 0 en algún producto y elija su proveedor.'); return; }
    setCreando(true);
    try {
      const r = await api.post<{ mensaje: string; ordenes: string[] }>('/pedido-sugerido/ordenes', { bodega, ordenes });
      setAjustes({});
      setCreadas(r.ordenes);
      await invalidarInventario(cliente);
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
    } finally {
      setCreando(false);
    }
  }

  const probando = !!(consulta.nivelServicio || consulta.diasRevision);
  const grupos = p?.grupos ?? [];
  const conProveedor = grupos.filter((g) => g.proveedor?.activo && g.lineas.some((l) => cantidadElegida(l, ajustes) > 0));

  return (
    <Pagina titulo="Pedido sugerido" guia="pedido-sugerido"
      descripcion="Qué pedir a cada proveedor y cuánto. Se calcula con el [[pronóstico|pronostico]] de cada producto, su stock, lo que ya viene en camino y el [[tiempo de entrega|tiempo-entrega]].">
      <Bloque titulo="Cómo se calcula">
        <form className="pedido-parametros" onSubmit={recalcular} aria-label="Datos del cálculo">
          <Campo etiqueta="Nivel de servicio (%)" id="pedido-nivel" termino="nivel-servicio" ayuda="Más alto = se pide más, para que no se acabe.">
            <input id="pedido-nivel" inputMode="decimal" value={nivel} onChange={(e) => setNivel(e.target.value)} aria-describedby="pedido-nivel-ayuda" required />
          </Campo>
          <Campo etiqueta="Revisar cada (días)" id="pedido-revision" termino="revisar-cada" ayuda="Cada cuántos días le hace pedidos a los proveedores.">
            <input id="pedido-revision" type="number" min={1} max={90} step={1} value={revision} onChange={(e) => setRevision(e.target.value)} aria-describedby="pedido-revision-ayuda" required />
          </Campo>
          <button type="submit" className="boton boton-secundario">Recalcular</button>
          {probando && <button type="button" className="boton boton-texto" onClick={restablecer}>Volver a los de la empresa</button>}
        </form>
        <p className="texto-ayuda">
          {p && (probando
            ? `Probando ${fmtNum(p.parametros.nivelServicio)} % y revisión cada ${p.parametros.diasRevision} días (no se guardan). Los de la empresa son ${fmtNum(p.empresa.nivelServicio)} % y ${p.empresa.diasRevision} días.`
            : `Son los datos de la empresa.`)}
          {esAdmin && <> Para cambiarlos siempre, vaya a <Link to="/empresa">Mi empresa</Link>.</>}
          {' '}Cantidad sugerida = lo que se espera vender mientras llega el pedido y hasta la próxima revisión + <Termino id="stock-seguridad">stock de seguridad</Termino>{' '}
          (nunca menos que el stock mínimo) − lo que ya hay (stock de toda la empresa, en camino y por recibir). Toque «¿Por qué?» para ver el cálculo de cada producto.
        </p>
        <label className="casilla">
          <input type="checkbox" checked={params.get('todos') === 'true'} onChange={(e) => {
            const nuevo = new URLSearchParams(params);
            if (e.target.checked) nuevo.set('todos', 'true'); else nuevo.delete('todos');
            setParams(nuevo);
          }} />
          Mostrar también los productos que no necesitan pedido
        </label>
      </Bloque>

      {q.isPending ? <Cargando texto="Calculando el pronóstico de cada producto…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : p && (
        <>
          <dl className="cifras" aria-label="Resumen del pedido">
            <div><dt>Productos revisados</dt><dd>{fmtNum(p.resumen.productosRevisados)}</dd></div>
            <div><dt>Productos a pedir</dt><dd>{fmtNum(p.resumen.productosAPedir)}</dd></div>
            <div><dt>Con historia corta</dt><dd>{fmtNum(p.resumen.historiaCorta)}</dd></div>
            {p.resumen.valorEstimado !== undefined && <div><dt>Valor estimado</dt><dd>{fmtPesos(p.resumen.valorEstimado)}</dd></div>}
          </dl>
          {q.isFetching && <p className="texto-ayuda" role="status">Recalculando…</p>}
          {creadas.length > 0 && (
            <Mensaje tipo="exito">
              Órdenes creadas en borrador: {creadas.join(', ')}. <Link to="/compras?estado=BORRADOR">Revíselas y envíelas en Órdenes de compra</Link>.
            </Mensaje>
          )}
          {grupos.length === 0 ? (
            <Mensaje tipo="info">{p.resumen.productosRevisados === 0
              ? 'Todavía no hay productos con salidas. El pedido sugerido se calcula con las salidas de cada producto: vuelva cuando haya registrado algunas.'
              : 'No hace falta pedir nada por ahora: lo que hay alcanza hasta que llegue un nuevo pedido.'}</Mensaje>
          ) : grupos.map((g) => (
            <GrupoProveedor key={g.proveedor?.id ?? 'sin'} g={g} pedido={p} esAdmin={esAdmin} ajustes={ajustes}
              cambiar={(codigo, v) => setAjustes({ ...ajustes, [codigo]: v })} crear={(gs) => void crear(gs)} creando={creando}
              elegido={elegidos['sin-proveedor'] ?? ''} elegir={(id) => setElegidos({ ...elegidos, 'sin-proveedor': id })} />
          ))}
          {error && <Mensaje tipo="error">{error}</Mensaje>}
          <div className="pedido-pie">
            <p className="texto-ayuda">Calculado el {fechaLegible(p.generado.slice(0, 10))} a las {p.generado.slice(11, 16)}. La semana del {fechaLegible(p.semanaActual)} aún no cuenta para el pronóstico.</p>
            <div className="acciones">
              <button type="button" className="boton boton-secundario" onClick={() => guardarArchivo(new Blob([csvPedido(p, esAdmin)], { type: 'text/csv;charset=utf-8' }), `pedido_sugerido_${fechaIso()}.csv`)}>
                Descargar para Excel
              </button>
              {esAdmin && conProveedor.length > 0 && (
                <>
                  <Campo etiqueta="Recibir en" id="pedido-bodega">
                    <select id="pedido-bodega" value={bodega} onChange={(e) => setBodega(e.target.value)}>
                      {(bodegas.data ?? []).filter((b) => b.activo).map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}
                    </select>
                  </Campo>
                  <button type="button" className="boton boton-principal" disabled={creando} onClick={() => void crear(conProveedor)}>
                    Crear {conProveedor.length === 1 ? 'la orden' : `las ${conProveedor.length} órdenes`} en borrador
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </Pagina>
  );
}
