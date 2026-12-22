// Proveedores: todos los consultan; solo ADMIN los crea, edita, inactiva y reactiva.
// Un proveedor no se borra: se inactiva y su historial de compras se conserva.
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/cliente';
import { invalidarInventario, useProveedores } from '../api/consultas';
import type { Proveedor } from '../api/tipos';
import { BarraLista, CajaBuscar, ResultadoLista, useFiltrosDireccion } from '../busqueda/Filtros';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { Ventana } from '../componentes/Ventana';
import { useSesion } from '../sesion/Sesion';

interface Datos { nit: string; nombre: string; contacto: string; telefono: string; correo: string; direccion: string; diasEntrega: string }
const VACIO: Datos = { nit: '', nombre: '', contacto: '', telefono: '', correo: '', direccion: '', diasEntrega: '' };
const recortar = (d: Datos): Datos => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.trim()])) as unknown as Datos;

function CamposProveedor({ d, cambiar, prefijo, enfocar }: { d: Datos; cambiar(d: Datos): void; prefijo: string; enfocar?: boolean }) {
  const campo = (k: keyof Datos) => ({ value: d[k], onChange: (e: { target: { value: string } }) => cambiar({ ...d, [k]: e.target.value }) });
  return (
    <div className="rejilla">
      <Campo etiqueta="Nombre o razón social" id={`${prefijo}-nombre`}>
        <input id={`${prefijo}-nombre`} {...campo('nombre')} minLength={2} maxLength={100} required autoFocus={enfocar} autoComplete="organization" />
      </Campo>
      <Campo etiqueta="NIT" id={`${prefijo}-nit`} termino="nit" ayuda="Opcional. Si no escribe el número después del guion, la aplicación lo calcula.">
        <input id={`${prefijo}-nit`} {...campo('nit')} maxLength={20} inputMode="numeric" autoComplete="off" placeholder="900123456-8" aria-describedby={`${prefijo}-nit-ayuda`} />
      </Campo>
      <Campo etiqueta="Persona de contacto" id={`${prefijo}-contacto`}>
        <input id={`${prefijo}-contacto`} {...campo('contacto')} maxLength={100} autoComplete="name" placeholder="Opcional" />
      </Campo>
      <Campo etiqueta="Teléfono" id={`${prefijo}-telefono`}>
        <input id={`${prefijo}-telefono`} type="tel" {...campo('telefono')} maxLength={30} autoComplete="tel" placeholder="Opcional" />
      </Campo>
      <Campo etiqueta="Correo" id={`${prefijo}-correo`}>
        <input id={`${prefijo}-correo`} type="email" {...campo('correo')} maxLength={254} autoComplete="email" placeholder="Opcional" />
      </Campo>
      <Campo etiqueta="Dirección" id={`${prefijo}-direccion`} ancho>
        <input id={`${prefijo}-direccion`} {...campo('direccion')} maxLength={200} autoComplete="street-address" placeholder="Opcional" />
      </Campo>
      {/* El pedido sugerido lo usa mientras no haya órdenes recibidas para medir el tiempo real */}
      <Campo etiqueta="Días de entrega acordados" id={`${prefijo}-dias`}
        termino="tiempo-entrega" ayuda="Opcional. Cuántos días tarda en llegar un pedido. Cuando ya haya órdenes recibidas, el pedido sugerido usa lo que de verdad tardó.">
        <input id={`${prefijo}-dias`} type="number" min={0} max={365} step={1} inputMode="numeric" {...campo('diasEntrega')} placeholder="Opcional"
          aria-describedby={`${prefijo}-dias-ayuda`} />
      </Campo>
    </div>
  );
}

function EditarProveedor({ p, alCerrar }: { p: Proveedor; alCerrar(): void }) {
  const [d, setD] = useState<Datos>({ nit: p.nit, nombre: p.nombre, contacto: p.contacto, telefono: p.telefono, correo: p.correo, direccion: p.direccion, diasEntrega: p.diasEntrega === null ? '' : String(p.diasEntrega) });
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cliente = useQueryClient();
  const avisar = useAvisos();

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    try {
      const r = await api.put<{ mensaje: string }>('/proveedores/' + p.id, recortar(d));
      await invalidarInventario(cliente);
      alCerrar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo={`Editar proveedor ${p.nombre}`} alCerrar={alCerrar} ancha>
      <form onSubmit={guardar} className="formulario">
        <CamposProveedor d={d} cambiar={setD} prefijo="ep" enfocar />
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Guardar cambios</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

function CambiarEstado({ p, alCerrar }: { p: Proveedor; alCerrar(): void }) {
  const activar = !p.activo;
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cliente = useQueryClient();
  const avisar = useAvisos();

  async function confirmar() {
    setEnviando(true);
    try {
      const r = await api.patch<{ mensaje: string }>(`/proveedores/${p.id}/estado`, { activo: activar });
      await invalidarInventario(cliente);
      alCerrar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo={activar ? 'Reactivar proveedor' : 'Desactivar proveedor'} alCerrar={alCerrar}>
      <div className="formulario">
        <p>¿{activar ? 'Reactivar' : 'Desactivar'} a <strong>{p.nombre}</strong>?</p>
        {!activar && <p>Ya no se le podrán hacer órdenes ni compras directas. Sus compras anteriores se conservan y puede reactivarlo cuando quiera. Antes debe recibir, cerrar o anular sus órdenes abiertas.</p>}
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="button" className={'boton ' + (activar ? 'boton-entrada' : 'boton-peligro')} onClick={() => void confirmar()} disabled={enviando} autoFocus>
            {activar ? 'Reactivar proveedor' : 'Desactivar proveedor'}
          </button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </div>
    </Ventana>
  );
}

export function Proveedores() {
  const { puede } = useSesion();
  const esAdmin = puede('ADMIN');
  const { filtros: f, cambiar, quitar } = useFiltrosDireccion({ texto: '' });
  const q = useProveedores(f.texto ? { texto: f.texto } : {});
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const [nuevo, setNuevo] = useState<Datos>(VACIO);
  const [error, setError] = useState('');
  const [abierto, setAbierto] = useState<{ accion: 'editar' | 'estado'; p: Proveedor } | null>(null);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const r = await api.post<{ mensaje: string }>('/proveedores', recortar(nuevo));
      setNuevo(VACIO);
      await invalidarInventario(cliente);
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
    }
  }

  const lista = q.data ?? [];
  return (
    <Pagina titulo="Proveedores" guia="proveedores"
      descripcion="Las empresas o personas a las que les compra la mercancía. Se usan en las órdenes de compra y en las compras directas.">
      {esAdmin && (
        <Bloque titulo="Nuevo proveedor">
          <form onSubmit={crear} className="formulario" id="form-proveedor">
            <CamposProveedor d={nuevo} cambiar={setNuevo} prefijo="np" />
            {error && <Mensaje tipo="error">{error}</Mensaje>}
            <div className="acciones"><button type="submit" className="boton boton-principal">Crear proveedor</button></div>
          </form>
        </Bloque>
      )}

      <Bloque titulo="Proveedores registrados" acciones={<button type="button" className="boton boton-secundario boton-chico" onClick={() => void q.refetch()}>Actualizar</button>}>
        <BarraLista hayFiltros={f.texto !== ''} alQuitar={quitar}
          buscar={<CajaBuscar id="filtro-proveedores" valor={f.texto} alCambiar={(texto) => cambiar({ texto })} ejemplo="Nombre, NIT o contacto"
            queBusca="Busca por el nombre, el NIT o el contacto del proveedor." />} />
        {q.isPending ? <Cargando texto="Cargando proveedores…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
          <ResultadoLista cantidad={lista.length} singular="proveedor" plural="proveedores" texto={f.texto} sugerencias={[]}
            queBusca="el nombre, el NIT o el contacto" alQuitar={quitar}
            vacio={<Mensaje tipo="info">Todavía no hay proveedores. Agregue el primero en «Nuevo proveedor» para poder hacer órdenes de compra.</Mensaje>} />
        )}
        {q.isSuccess && lista.length > 0 && (
          <div className="tabla-marco" role="region" aria-label="Proveedores registrados" tabIndex={0}>
            <table className="tabla tabla-apilable" id="tabla-proveedores">
              <caption className="solo-lectores">Proveedores registrados</caption>
              <thead>
                <tr><th scope="col">Nombre</th><th scope="col">NIT</th><th scope="col">Contacto</th><th scope="col">Teléfono y correo</th>
                  <th scope="col">Estado</th><th scope="col" className="num">Días de entrega</th><th scope="col" className="num">Órdenes abiertas</th><th scope="col">Última compra</th>
                  {esAdmin && <th scope="col">Acciones</th>}</tr>
              </thead>
              <tbody>
                {lista.map((p) => (
                  <tr key={p.id} data-proveedor={p.nombre} className={'fila-producto ' + (p.activo ? 'estado-normal' : 'estado-inactivo')}>
                    <td data-etiqueta="Nombre"><strong>{p.nombre}</strong>{p.direccion && <div className="texto-ayuda texto-celda">{p.direccion}</div>}</td>
                    <td data-etiqueta="NIT" className="celda-codigo">{p.nit || '—'}</td>
                    <td data-etiqueta="Contacto">{p.contacto || '—'}</td>
                    <td data-etiqueta="Teléfono y correo">
                      {p.telefono && <div><a href={'tel:' + p.telefono.replace(/[^\d+]/g, '')}>{p.telefono}</a></div>}
                      {p.correo && <div><a href={'mailto:' + p.correo}>{p.correo}</a></div>}
                      {!p.telefono && !p.correo && '—'}
                    </td>
                    <td data-etiqueta="Estado"><span className={'etiqueta-estado ' + (p.activo ? 'estado-normal' : 'estado-inactivo')}>{p.activo ? 'Activo' : 'Inactivo'}</span></td>
                    <td data-etiqueta="Días de entrega" className="num">{p.diasEntrega === null ? '—' : p.diasEntrega}</td>
                    <td data-etiqueta="Órdenes abiertas" className="num">{p.ordenesAbiertas ? <Link to={`/compras?proveedor=${p.id}`}>{p.ordenesAbiertas}</Link> : 0}</td>
                    <td data-etiqueta="Última compra">{p.ultimaCompra || '—'}</td>
                    {esAdmin && (
                      <td data-etiqueta="Acciones">
                        <div className="acciones-fila">
                          <button type="button" className="boton boton-chico boton-secundario" onClick={() => setAbierto({ accion: 'editar', p })} aria-label={`Editar ${p.nombre}`}>Editar</button>
                          <button type="button" className={'boton boton-chico ' + (p.activo ? 'boton-texto' : 'boton-entrada')} onClick={() => setAbierto({ accion: 'estado', p })}
                            aria-label={`${p.activo ? 'Desactivar' : 'Reactivar'} ${p.nombre}`}>{p.activo ? 'Desactivar' : 'Reactivar'}</button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Bloque>
      {abierto?.accion === 'editar' && <EditarProveedor p={abierto.p} alCerrar={() => setAbierto(null)} />}
      {abierto?.accion === 'estado' && <CambiarEstado p={abierto.p} alCerrar={() => setAbierto(null)} />}
    </Pagina>
  );
}
