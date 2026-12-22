// Ficha del producto: estado, cifras, gráfica del stock, últimos movimientos y acciones.
// El historial y el stock son de la bodega de trabajo; además muestra el stock de cada bodega.
import { useQuery } from '@tanstack/react-query';
import { api, rutaProducto } from '../api/cliente';
import { claves } from '../api/consultas';
import type { Ficha, ProductoStock } from '../api/tipos';
import { TODAS, useBodega } from '../bodega/BodegaActual';
import { EtiquetaEstado } from '../componentes/EtiquetaEstado';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Ventana } from '../componentes/Ventana';
import { Link } from 'react-router';
import { esEntrada, estadoDe, fmtNum, fmtPesos, textoTipo } from '../util/formato';
import { BotonesProducto } from './AccionesProducto';
import { GraficaStock } from './GraficaStock';
import { BloquePronostico } from '../prediccion/BloquePronostico';
import { useSesion } from '../sesion/Sesion';

export function FichaProducto({ codigo, alCerrar }: { codigo: string; alCerrar(): void }) {
  const { bodega, nombre } = useBodega();
  const { puede } = useSesion();
  const puedeEtiquetar = puede('ADMIN', 'BODEGA');
  const q = useQuery({ queryKey: claves.ficha(codigo, bodega), queryFn: () => api.get<Ficha>(rutaProducto(codigo), { bodega }) });
  const f = q.data;
  const titulo = f ? `${f.producto.codigo} — ${f.producto.nombre}` : 'Ficha del producto';

  let cuerpo;
  if (q.isPending) cuerpo = <Cargando texto="Cargando ficha…" />;
  else if (q.isError) cuerpo = <Mensaje tipo="error">{textoError(q.error)}</Mensaje>;
  else if (f) {
    const p = f.producto;
    const total = f.stockTotal ?? f.stock;
    const producto: ProductoStock = { codigo: p.codigo, codigoBarras: p.codigoBarras ?? '', nombre: p.nombre, unidad: p.unidad, grupo: p.grupo, stockMin: p.stockMin, cantidad: f.stock, activo: p.activo, total };
    // El estado (alertas) se calcula con el total de la empresa
    const estado = estadoDe({ activo: p.activo, cantidad: total, stockMin: p.stockMin });
    const variasBodegas = (f.porBodega?.length ?? 0) > 1;
    cuerpo = (
      <div className="ficha">
        <p className="ficha-datos">
          <EtiquetaEstado estado={estado} />
          <span>Grupo <strong>{p.grupo}</strong></span>
          <span>Unidad <strong>{p.unidad}</strong></span>
          {p.creado && <span>Creado el {p.creado}</span>}
          <span>Código de barras <strong className="codigo-barras-texto">{p.codigoBarras || 'sin código'}</strong></span>
        </p>
        <dl className="cifras">
          <div><dt>{bodega === TODAS ? 'Stock total' : `Stock en ${nombre}`}</dt><dd>{fmtNum(f.stock)}</dd></div>
          {bodega !== TODAS && total !== f.stock && <div><dt>Total empresa</dt><dd>{fmtNum(total)}</dd></div>}
          {(f.enTransito ?? 0) > 0 && <div><dt>En camino</dt><dd>{fmtNum(f.enTransito)}</dd></div>}
          {(f.porRecibir ?? 0) > 0 && <div><dt>Por recibir de proveedores</dt><dd>{fmtNum(f.porRecibir)}</dd></div>}
          {f.ultimaCompra && <div><dt>Último costo de compra</dt><dd>{fmtPesos(f.ultimaCompra.costo)}</dd></div>}
          <div><dt>Stock mínimo</dt><dd>{fmtNum(p.stockMin)}</dd></div>
          <div><dt>Total que entró</dt><dd>{fmtNum(f.totales.ingresos)}</dd></div>
          <div><dt>Total retirado</dt><dd>{fmtNum(f.totales.salidas)}</dd></div>
          <div><dt>Movimientos</dt><dd>{fmtNum(f.totales.movimientos)}</dd></div>
        </dl>

        {variasBodegas && (
          <>
            <h3 className="subtitulo">Stock por bodega</h3>
            <ul className="lista-bodegas" aria-label="Stock por bodega">
              {f.porBodega!.map((b) => (
                <li key={b.codigo} className={b.codigo === bodega ? 'actual' : undefined}>
                  <span>{b.nombre}{!b.activo && ' (inactiva)'}</span> <strong>{fmtNum(b.stock)} {p.unidad}</strong>
                </li>
              ))}
            </ul>
          </>
        )}

        {f.ultimaCompra && (
          <p className="texto-ayuda">Última compra: {f.ultimaCompra.fecha} a {f.ultimaCompra.proveedor}, a {fmtPesos(f.ultimaCompra.costo)} por {p.unidad.toLowerCase()}.</p>
        )}
        {(f.ordenesAbiertas?.length ?? 0) > 0 && (
          <>
            <h3 className="subtitulo">Pedido a proveedores</h3>
            <ul className="lista-bodegas" aria-label="Órdenes de compra abiertas con este producto">
              {f.ordenesAbiertas!.map((o) => (
                <li key={o.numero}>
                  <span><Link to={`/compras?estado=ABIERTAS`}>{o.numero}</Link> · {o.bodega}{o.fechaEsperada && ` · llega ${o.fechaEsperada}`}</span>
                  <strong>{fmtNum(o.pendiente)} {p.unidad}</strong>
                </li>
              ))}
            </ul>
          </>
        )}

        <h3 className="subtitulo">Stock en el tiempo ({p.unidad})</h3>
        <GraficaStock serie={f.serie} hoy={f.hoy} stockMin={p.stockMin} unidad={p.unidad} />

        {/* La demanda es de toda la empresa (no depende de la bodega de trabajo) */}
        <h3 className="subtitulo">Pronóstico de la demanda ({p.unidad} por semana, toda la empresa)</h3>
        <BloquePronostico codigo={p.codigo} />

        <h3 className="subtitulo">Últimos movimientos {bodega === TODAS ? 'en todas las bodegas' : `en ${nombre}`}</h3>
        {f.movimientos.length === 0 ? (
          <Mensaje tipo="info">Este producto aún no tiene movimientos{bodega === TODAS ? '' : ' en esta bodega'}.</Mensaje>
        ) : (
          <div className="tabla-marco" role="region" aria-label="Últimos movimientos del producto" tabIndex={0}>
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Tipo</th>{bodega === TODAS && <th>Bodega</th>}<th className="num">Cantidad</th><th className="num">Stock</th><th>Usuario</th><th>Observaciones</th></tr></thead>
              <tbody>
                {f.movimientos.map((m, i) => (
                  <tr key={i}>
                    <td>{m.fecha}</td>
                    <td className={esEntrada(m.tipo) ? 'texto-entrada' : 'texto-salida'}>{textoTipo(m.tipo)}{m.traslado && <> · {m.traslado}</>}{m.recepcion && <> · {m.recepcion}</>}</td>
                    {bodega === TODAS && <td>{m.bodega}</td>}
                    <td className="num">{fmtNum(m.cantidad)}</td>
                    <td className="num">{fmtNum(m.saldo)}</td>
                    <td>{m.usuario}</td>
                    <td>{m.motivo && <strong>{m.motivo}</strong>}{m.motivo && m.observaciones ? ' — ' : ''}{m.observaciones}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {f.totales.movimientos > f.movimientos.length && (
          <p className="texto-ayuda">Se muestran los {f.movimientos.length} más recientes de {f.totales.movimientos}. El historial completo está en Reportes.</p>
        )}
        <div className="acciones">
          <BotonesProducto producto={producto} conVer={false} />
          <Link className="boton boton-secundario boton-chico" to={'/kardex?codigo=' + encodeURIComponent(p.codigo)} onClick={alCerrar}>Kardex</Link>
          {puedeEtiquetar && <Link className="boton boton-secundario boton-chico" to={'/etiquetas?codigos=' + encodeURIComponent(p.codigo)} onClick={alCerrar}>Imprimir etiquetas</Link>}
          <button type="button" className="boton boton-secundario boton-chico" onClick={alCerrar}>Cerrar</button>
        </div>
      </div>
    );
  }
  return <Ventana titulo={titulo} alCerrar={alCerrar} ancha>{cuerpo}</Ventana>;
}
