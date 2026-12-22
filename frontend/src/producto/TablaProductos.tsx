// Tabla de productos con su estado como franja de color y la columna de acciones.
// En el celular cada fila se muestra como una ficha (ver estilos: .tabla-apilable).
// Puede mostrar el total de la empresa y lo que viene en camino (solo cuando aporta algo).
import type { ProductoStock } from '../api/tipos';
import { EtiquetaEstado } from '../componentes/EtiquetaEstado';
import { claseEstado, estadoDe, fmtNum } from '../util/formato';
import { BotonesProducto } from './AccionesProducto';

interface Props {
  productos: ProductoStock[];
  titulo: string;
  mostrarTotal?: boolean;
  mostrarTransito?: boolean;
  /** Lo pedido a proveedores que aún no llega. */
  mostrarPorRecibir?: boolean;
}

export function TablaProductos({ productos, titulo, mostrarTotal = false, mostrarTransito = false, mostrarPorRecibir = false }: Props) {
  return (
    <div className="tabla-marco" role="region" aria-label={titulo} tabIndex={0}>
      <table className={'tabla tabla-apilable tabla-productos' + (mostrarTotal || mostrarTransito || mostrarPorRecibir ? ' columnas-extra' : '')}>
        <caption className="solo-lectores">{titulo}</caption>
        <thead>
          <tr>
            <th scope="col">Código</th><th scope="col">Nombre</th><th scope="col">Unidad</th><th scope="col">Grupo</th>
            <th scope="col" className="num">Stock mín.</th><th scope="col" className="num">Stock actual</th>
            {mostrarTotal && <th scope="col" className="num">Total empresa</th>}
            {mostrarTransito && <th scope="col" className="num">En camino</th>}
            {mostrarPorRecibir && <th scope="col" className="num">Por recibir</th>}
            <th scope="col">Estado</th><th scope="col">Acciones</th>
          </tr>
        </thead>
        <tbody>
          {productos.map((p) => {
            const estado = p.estado ?? estadoDe(p);
            return (
              <tr key={p.codigo} className={'fila-producto ' + claseEstado[estado]} data-codigo={p.codigo}>
                <td data-etiqueta="Código" className="celda-codigo">{p.codigo}</td>
                <td data-etiqueta="Nombre" className="celda-nombre">{p.nombre}</td>
                <td data-etiqueta="Unidad">{p.unidad}</td>
                <td data-etiqueta="Grupo">{p.grupo}</td>
                <td data-etiqueta="Stock mín." className="num">{fmtNum(p.stockMin)}</td>
                <td data-etiqueta="Stock actual" className="num celda-stock">{fmtNum(p.cantidad)}</td>
                {mostrarTotal && <td data-etiqueta="Total empresa" className="num celda-total">{fmtNum(p.total ?? p.cantidad)}</td>}
                {mostrarTransito && <td data-etiqueta="En camino" className="num celda-transito">{p.enTransito ? fmtNum(p.enTransito) : '—'}</td>}
                {mostrarPorRecibir && <td data-etiqueta="Por recibir" className="num celda-por-recibir">{p.porRecibir ? fmtNum(p.porRecibir) : '—'}</td>}
                <td data-etiqueta="Estado"><EtiquetaEstado estado={estado} /></td>
                <td data-etiqueta="Acciones"><BotonesProducto producto={p} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
