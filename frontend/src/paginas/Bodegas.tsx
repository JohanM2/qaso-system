// Bodegas de la empresa (solo ADMIN): crear, editar, inactivar y reactivar.
// Las bodegas no se borran: su historial se conserva. Los usuarios BODEGA se asignan en Usuarios.
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/cliente';
import { invalidarInventario, useBodegas } from '../api/consultas';
import type { Bodega } from '../api/tipos';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { Ventana } from '../componentes/Ventana';
import { useSesion } from '../sesion/Sesion';
import { fmtNum } from '../util/formato';

/** Después de cambiar bodegas se recargan las consultas y la sesión (que trae las bodegas donde registra). */
function useRecargar() {
  const cliente = useQueryClient();
  const { actualizar } = useSesion();
  return async () => { await Promise.all([invalidarInventario(cliente), actualizar()]); };
}

function EditarBodega({ b, alCerrar }: { b: Bodega; alCerrar(): void }) {
  const [nombre, setNombre] = useState(b.nombre);
  const [direccion, setDireccion] = useState(b.direccion);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const recargar = useRecargar();
  const avisar = useAvisos();

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setEnviando(true);
    try {
      const r = await api.put<{ mensaje: string }>('/bodegas/' + encodeURIComponent(b.codigo), { nombre: nombre.trim(), direccion: direccion.trim() });
      await recargar();
      alCerrar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo={`Editar bodega ${b.codigo}`} alCerrar={alCerrar}>
      <form onSubmit={guardar} className="formulario">
        <div className="rejilla">
          <Campo etiqueta="Código (no se puede cambiar)" id="eb-codigo"><input id="eb-codigo" value={b.codigo} disabled /></Campo>
          <Campo etiqueta="Nombre de la bodega" id="eb-nombre">
            <input id="eb-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} minLength={2} maxLength={100} required autoFocus />
          </Campo>
          <Campo etiqueta="Dirección" id="eb-direccion" ancho>
            <input id="eb-direccion" value={direccion} onChange={(e) => setDireccion(e.target.value)} maxLength={200} placeholder="Opcional" />
          </Campo>
        </div>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Guardar cambios</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

function CambiarEstado({ b, alCerrar }: { b: Bodega; alCerrar(): void }) {
  const activar = !b.activo;
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const recargar = useRecargar();
  const avisar = useAvisos();

  async function confirmar() {
    setEnviando(true);
    try {
      const r = await api.patch<{ mensaje: string }>(`/bodegas/${encodeURIComponent(b.codigo)}/estado`, { activo: activar });
      await recargar();
      alCerrar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo={activar ? `Reactivar ${b.codigo}` : `Desactivar ${b.codigo}`} alCerrar={alCerrar}>
      <div className="formulario">
        <p>¿{activar ? 'Reactivar' : 'Desactivar'} la bodega <strong>{b.nombre}</strong>?</p>
        {!activar && <p>Ya no recibirá movimientos ni traslados. Su historia se conserva y puede reactivarla cuando quiera. Antes debe quedar vacía y sin traslados en camino.</p>}
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="button" className={'boton ' + (activar ? 'boton-entrada' : 'boton-peligro')} onClick={() => void confirmar()} disabled={enviando} autoFocus>
            {activar ? 'Reactivar bodega' : 'Desactivar bodega'}
          </button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </div>
    </Ventana>
  );
}

export function Bodegas() {
  const q = useBodegas();
  const recargar = useRecargar();
  const avisar = useAvisos();
  const [nueva, setNueva] = useState({ codigo: '', nombre: '', direccion: '' });
  const [error, setError] = useState('');
  const [abierta, setAbierta] = useState<{ accion: 'editar' | 'estado'; b: Bodega } | null>(null);

  async function crear(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const r = await api.post<{ mensaje: string }>('/bodegas', { codigo: nueva.codigo.trim().toUpperCase(), nombre: nueva.nombre.trim(), direccion: nueva.direccion.trim() });
      setNueva({ codigo: '', nombre: '', direccion: '' });
      await recargar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
    }
  }

  return (
    <Pagina titulo="Bodegas" guia="bodegas"
      descripcion="Los lugares donde se guarda la mercancía. Cada [[bodega|bodega]] tiene su propio stock, y la mercancía pasa de una a otra con [[traslados|traslado]].">
      <Bloque titulo="Nueva bodega">
        <form onSubmit={crear} className="formulario">
          <div className="rejilla">
            <Campo etiqueta="Código de la bodega" id="nb-codigo" ayuda="Una palabra corta, como NORTE o LOCAL2: letras sin tilde, números o guiones (hasta 20). No se puede cambiar.">
              <input id="nb-codigo" value={nueva.codigo} onChange={(e) => setNueva({ ...nueva, codigo: e.target.value.toUpperCase() })} maxLength={20}
                pattern="[A-Za-z0-9_\-]{1,20}" autoComplete="off" autoCapitalize="characters" spellCheck={false} required aria-describedby="nb-codigo-ayuda" placeholder="NORTE" />
            </Campo>
            <Campo etiqueta="Nombre de la bodega" id="nb-nombre">
              <input id="nb-nombre" value={nueva.nombre} onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} minLength={2} maxLength={100} required placeholder="Bodega norte" />
            </Campo>
            <Campo etiqueta="Dirección" id="nb-direccion" ancho>
              <input id="nb-direccion" value={nueva.direccion} onChange={(e) => setNueva({ ...nueva, direccion: e.target.value })} maxLength={200} placeholder="Opcional" />
            </Campo>
          </div>
          {error && <Mensaje tipo="error">{error}</Mensaje>}
          <div className="acciones"><button type="submit" className="boton boton-principal">Crear bodega</button></div>
        </form>
      </Bloque>

      <Bloque titulo="Bodegas registradas" acciones={<button type="button" className="boton boton-secundario boton-chico" onClick={() => void q.refetch()}>Actualizar</button>}>
        {q.isPending ? <Cargando texto="Cargando bodegas…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
          <div className="tabla-marco" role="region" aria-label="Bodegas registradas" tabIndex={0}>
            <table className="tabla tabla-apilable" id="tabla-bodegas">
              <caption className="solo-lectores">Bodegas registradas</caption>
              <thead>
                <tr><th scope="col">Código</th><th scope="col">Nombre</th><th scope="col">Dirección</th><th scope="col">Estado</th>
                  <th scope="col" className="num">Productos con stock</th><th scope="col" className="num">Unidades</th><th scope="col" className="num">En camino</th>
                  <th scope="col">Usuarios de bodega</th><th scope="col">Acciones</th></tr>
              </thead>
              <tbody>
                {q.data!.map((b) => (
                  <tr key={b.codigo} data-bodega={b.codigo} className={'fila-producto ' + (b.activo ? 'estado-normal' : 'estado-inactivo')}>
                    <td data-etiqueta="Código" className="celda-codigo">{b.codigo}</td>
                    <td data-etiqueta="Nombre">{b.nombre}{b.predeterminada && <span className="texto-ayuda"> (predeterminada)</span>}</td>
                    <td data-etiqueta="Dirección">{b.direccion || '—'}</td>
                    <td data-etiqueta="Estado"><span className={'etiqueta-estado ' + (b.activo ? 'estado-normal' : 'estado-inactivo')}>{b.activo ? 'Activa' : 'Inactiva'}</span></td>
                    <td data-etiqueta="Productos con stock" className="num">{fmtNum(b.productosConStock)}</td>
                    <td data-etiqueta="Unidades" className="num">{fmtNum(b.unidades)}</td>
                    <td data-etiqueta="En tránsito" className="num">{b.trasladosEnTransito ? <Link to="/traslados?estado=EN_TRANSITO">{b.trasladosEnTransito}</Link> : 0}</td>
                    <td data-etiqueta="Usuarios BODEGA">{b.usuarios?.length ? b.usuarios.join(', ') : '—'}</td>
                    <td data-etiqueta="Acciones">
                      <div className="acciones-fila">
                        <button type="button" className="boton boton-chico boton-secundario" onClick={() => setAbierta({ accion: 'editar', b })} aria-label={`Editar ${b.codigo}`}>Editar</button>
                        {!b.predeterminada && (
                          <button type="button" className={'boton boton-chico ' + (b.activo ? 'boton-texto' : 'boton-entrada')} onClick={() => setAbierta({ accion: 'estado', b })}
                            aria-label={`${b.activo ? 'Desactivar' : 'Reactivar'} ${b.codigo}`}>{b.activo ? 'Desactivar' : 'Reactivar'}</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="texto-ayuda">Para que un usuario de bodega registre en una bodega, asígnesela en <Link to="/usuarios">Usuarios</Link>. Los administradores registran en todas.</p>
      </Bloque>
      {abierta?.accion === 'editar' && <EditarBodega b={abierta.b} alCerrar={() => setAbierta(null)} />}
      {abierta?.accion === 'estado' && <CambiarEstado b={abierta.b} alCerrar={() => setAbierta(null)} />}
    </Pagina>
  );
}
