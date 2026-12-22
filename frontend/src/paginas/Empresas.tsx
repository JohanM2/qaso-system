// Empresas (solo el operador de la plataforma): tarjetas de resumen, lista de empresas y
// las acciones de crear (con sus 2 administradores), editar e inactivar o reactivar.
// El operador ve conteos, nunca datos de negocio (productos, movimientos, compras).
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api } from '../api/cliente';
import { claves } from '../api/consultas';
import type { EmpresaPlataforma, ResumenPlataforma } from '../api/tipos';
import { useFilaElegida } from '../busqueda/direccion';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { Ventana } from '../componentes/Ventana';
import { CamposEmpresa, EMPRESA_VACIA, recortarEmpresa, type DatosFormEmpresa } from '../empresa/CamposEmpresa';
import { fmtNum } from '../util/formato';

interface Lista { resumen: ResumenPlataforma; empresas: EmpresaPlataforma[] }
const obtener = () => api.get<Lista>('/plataforma/empresas');

export interface AdminNuevo { usuario: string; nombre: string; clave: string }
const ADMIN_VACIO: AdminNuevo = { usuario: '', nombre: '', clave: '' };
const PATRON_USUARIO = /^[a-z0-9._-]{3,30}$/;

/** Revisa en el navegador lo mismo que el servidor sobre los 2 administradores. Devuelve el error o ''. */
export function revisarAdministradores(admins: AdminNuevo[]): string {
  for (const [i, a] of admins.entries()) {
    const n = i + 1;
    if (!PATRON_USUARIO.test(a.usuario.trim().toLowerCase())) return `El usuario del administrador ${n} debe tener de 3 a 30 letras minúsculas, números, puntos o guiones.`;
    if (a.nombre.trim().length < 2) return `Escriba el nombre del administrador ${n}.`;
    if (a.clave.length < 8 || a.clave.length > 128) return `La contraseña temporal del administrador ${n} debe tener de 8 a 128 letras, números o signos.`;
  }
  if (admins.length === 2 && admins[0].usuario.trim().toLowerCase() === admins[1].usuario.trim().toLowerCase()) return 'Los dos administradores no pueden tener el mismo usuario. Cambie uno.';
  return '';
}

function CrearEmpresa({ alCerrar }: { alCerrar(): void }) {
  const [d, setD] = useState<DatosFormEmpresa>(EMPRESA_VACIA);
  const [admins, setAdmins] = useState<AdminNuevo[]>([ADMIN_VACIO, ADMIN_VACIO]);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const cambiarAdmin = (i: number, k: keyof AdminNuevo, v: string) => setAdmins(admins.map((a, j) => (j === i ? { ...a, [k]: v } : a)));

  async function crear(e: FormEvent) {
    e.preventDefault();
    const problema = revisarAdministradores(admins);
    if (problema) { setError(problema); return; }
    setError('');
    setEnviando(true);
    try {
      const r = await api.post<{ mensaje: string }>('/plataforma/empresas', {
        ...recortarEmpresa(d), administradores: admins.map((a) => ({ usuario: a.usuario.trim().toLowerCase(), nombre: a.nombre.trim(), clave: a.clave }))
      });
      await cliente.invalidateQueries({ queryKey: claves.empresas });
      alCerrar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo="Nueva empresa" alCerrar={alCerrar} ancha>
      <form onSubmit={crear} className="formulario" id="form-nueva-empresa" noValidate>
        <CamposEmpresa d={d} cambiar={setD} prefijo="ne" enfocar />
        <fieldset className="grupo-campos">
          <legend>Administradores de la empresa</legend>
          <p className="texto-ayuda">
            Toda empresa tiene al menos 2 administradores. Entrarán con esta contraseña temporal y deberán cambiarla.
            El nombre de usuario no se puede repetir en toda la plataforma.
          </p>
          {admins.map((a, i) => (
            <div className="rejilla" key={i} data-administrador={i + 1}>
              <Campo etiqueta={`Usuario del administrador ${i + 1}`} id={`ne-admin-usuario-${i}`}>
                <input id={`ne-admin-usuario-${i}`} value={a.usuario} onChange={(e) => cambiarAdmin(i, 'usuario', e.target.value)} maxLength={30} required
                  autoCapitalize="none" spellCheck={false} autoComplete="off" />
              </Campo>
              <Campo etiqueta={`Nombre del administrador ${i + 1}`} id={`ne-admin-nombre-${i}`}>
                <input id={`ne-admin-nombre-${i}`} value={a.nombre} onChange={(e) => cambiarAdmin(i, 'nombre', e.target.value)} maxLength={100} required autoComplete="off" />
              </Campo>
              <Campo etiqueta={`Contraseña temporal ${i + 1}`} id={`ne-admin-clave-${i}`} ayuda="De 8 a 128 letras, números o signos. El administrador la cambia al entrar.">
                <input id={`ne-admin-clave-${i}`} type="password" value={a.clave} onChange={(e) => cambiarAdmin(i, 'clave', e.target.value)} minLength={8} maxLength={128}
                  required autoComplete="new-password" aria-describedby={`ne-admin-clave-${i}-ayuda`} />
              </Campo>
            </div>
          ))}
        </fieldset>
        <div aria-live="polite">{error && <Mensaje tipo="error">{error}</Mensaje>}</div>
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Crear empresa</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

function EditarEmpresa({ e: emp, alCerrar }: { e: EmpresaPlataforma; alCerrar(): void }) {
  const [d, setD] = useState<DatosFormEmpresa>({ nombre: emp.nombre, nit: emp.nit, direccion: emp.direccion, telefono: emp.telefono, correo: emp.correo });
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cliente = useQueryClient();
  const avisar = useAvisos();

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    setEnviando(true);
    try {
      const r = await api.put<{ mensaje: string }>('/plataforma/empresas/' + emp.id, recortarEmpresa(d));
      await cliente.invalidateQueries({ queryKey: claves.empresas });
      alCerrar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo={`Editar ${emp.nombre}`} alCerrar={alCerrar} ancha>
      <form onSubmit={guardar} className="formulario">
        <CamposEmpresa d={d} cambiar={setD} prefijo="ee" enfocar />
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Guardar cambios</button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

function CambiarEstadoEmpresa({ e: emp, alCerrar }: { e: EmpresaPlataforma; alCerrar(): void }) {
  const activar = !emp.activo;
  const [motivo, setMotivo] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cliente = useQueryClient();
  const avisar = useAvisos();

  async function confirmar(ev: FormEvent) {
    ev.preventDefault();
    if (!activar && motivo.trim().length < 5) { setError('Explique por qué desactiva la empresa (al menos 5 letras).'); return; }
    setEnviando(true);
    try {
      const r = await api.patch<{ mensaje: string }>(`/plataforma/empresas/${emp.id}/estado`, { activo: activar, motivo: motivo.trim() });
      await cliente.invalidateQueries({ queryKey: claves.empresas });
      alCerrar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
      setEnviando(false);
    }
  }

  return (
    <Ventana titulo={activar ? 'Reactivar empresa' : 'Desactivar empresa'} alCerrar={alCerrar}>
      <form onSubmit={confirmar} className="formulario" noValidate>
        <p>¿{activar ? 'Reactivar' : 'Desactivar'} <strong>{emp.nombre}</strong>?</p>
        {activar ? (
          <p>Sus usuarios activos podrán volver a entrar. Sus datos se conservaron.</p>
        ) : (
          <>
            <p>Se cerrarán las sesiones abiertas de sus usuarios y ya no podrán entrar. Sus datos se conservan y se puede reactivar después.</p>
            <Campo etiqueta="Motivo" id="motivo-empresa" ayuda="Al menos 5 letras. Queda guardado en la auditoría.">
              <textarea id="motivo-empresa" value={motivo} onChange={(ev) => setMotivo(ev.target.value)} maxLength={250} rows={3} required autoFocus
                aria-describedby="motivo-empresa-ayuda" />
            </Campo>
          </>
        )}
        <div aria-live="polite">{error && <Mensaje tipo="error">{error}</Mensaje>}</div>
        <div className="acciones">
          <button type="submit" className={'boton ' + (activar ? 'boton-entrada' : 'boton-peligro')} disabled={enviando} autoFocus={activar}>
            {activar ? 'Reactivar empresa' : 'Desactivar empresa'}
          </button>
          <button type="button" className="boton boton-secundario" onClick={alCerrar}>Cancelar</button>
        </div>
      </form>
    </Ventana>
  );
}

export function Empresas() {
  const q = useQuery({ queryKey: claves.empresas, queryFn: obtener });
  const [nueva, setNueva] = useState(false);
  const [abierto, setAbierto] = useState<{ accion: 'editar' | 'estado'; e: EmpresaPlataforma } | null>(null);
  const r = q.data?.resumen;
  const empresas = q.data?.empresas ?? [];
  // El buscador lleva a la fila de una empresa (?empresa=3)
  const elegida = useFilaElegida('empresa', 'data-empresa-id', q.isSuccess);

  return (
    <Pagina titulo="Empresas" descripcion="Negocios que usan QASO SYSTEM. Cada empresa ve solo sus datos; desde aquí se crean y se administran."
      acciones={<>
        <button type="button" className="boton boton-principal" onClick={() => setNueva(true)}>Nueva empresa</button>
        <button type="button" className="boton boton-secundario" onClick={() => void q.refetch()}>Actualizar</button>
      </>}>
      {q.isPending ? <Cargando /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : r && (
        <>
          <dl className="tablero" aria-label="Resumen de la plataforma" id="tarjetas-plataforma">
            <div><dt>Empresas activas</dt><dd>{fmtNum(r.activas)} <small>de {fmtNum(r.empresas)}</small></dd></div>
            <div className={r.inactivas > 0 ? 'tablero-bajo' : ''}><dt>Empresas inactivas</dt><dd>{fmtNum(r.inactivas)}</dd></div>
            <div><dt>Usuarios activos</dt><dd>{fmtNum(r.usuariosActivos)}</dd></div>
            <div><dt>Sesiones abiertas</dt><dd>{fmtNum(r.sesionesAbiertas)}</dd></div>
            <div className={r.ingresosFallidos24h > 0 ? 'tablero-sin' : ''}><dt>Ingresos fallidos (24 h)</dt><dd>{fmtNum(r.ingresosFallidos24h)}</dd></div>
          </dl>

          <Bloque titulo="Empresas registradas">
            <div className="tabla-marco" role="region" aria-label="Empresas registradas" tabIndex={0}>
              <table className="tabla tabla-apilable" id="tabla-empresas">
                <caption className="solo-lectores">Empresas registradas en la plataforma</caption>
                <thead>
                  <tr><th scope="col">Empresa</th><th scope="col">NIT</th><th scope="col">Estado</th><th scope="col" className="num">Usuarios activos</th>
                    <th scope="col" className="num">Administradores</th><th scope="col">Último acceso</th><th scope="col">Creada</th><th scope="col">Acciones</th></tr>
                </thead>
                <tbody>
                  {empresas.map((e) => (
                    <tr key={e.id} data-empresa={e.nombre} data-empresa-id={e.id}
                      className={'fila-producto ' + (e.activo ? 'estado-normal' : 'estado-inactivo') + (String(e.id) === elegida ? ' fila-elegida' : '')}>
                      <td data-etiqueta="Empresa">
                        <strong>{e.nombre}</strong>
                        {(e.correo || e.telefono) && <div className="texto-ayuda texto-celda">{[e.correo, e.telefono].filter(Boolean).join(' · ')}</div>}
                        {!e.activo && e.motivoInactivacion && <div className="texto-ayuda texto-celda">Desactivada el {e.inactivada}: {e.motivoInactivacion}</div>}
                      </td>
                      <td data-etiqueta="NIT" className="celda-codigo">{e.nit || '—'}</td>
                      <td data-etiqueta="Estado"><span className={'etiqueta-estado ' + (e.activo ? 'estado-normal' : 'estado-inactivo')}>{e.activo ? 'Activa' : 'Inactiva'}</span></td>
                      <td data-etiqueta="Usuarios activos" className="num">{fmtNum(e.usuariosActivos)}</td>
                      <td data-etiqueta="Administradores" className={'num' + (e.administradores < 2 ? ' texto-salida' : '')}>{fmtNum(e.administradores)}</td>
                      <td data-etiqueta="Último acceso">{e.ultimoAcceso || 'Nunca'}</td>
                      <td data-etiqueta="Creada">{e.creada}</td>
                      <td data-etiqueta="Acciones">
                        <div className="acciones-fila">
                          <button type="button" className="boton boton-chico boton-secundario" onClick={() => setAbierto({ accion: 'editar', e })} aria-label={`Editar ${e.nombre}`}>Editar</button>
                          <button type="button" className={'boton boton-chico ' + (e.activo ? 'boton-texto' : 'boton-entrada')} onClick={() => setAbierto({ accion: 'estado', e })}
                            aria-label={`${e.activo ? 'Desactivar' : 'Reactivar'} ${e.nombre}`}>{e.activo ? 'Desactivar' : 'Reactivar'}</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Bloque>
        </>
      )}
      {nueva && <CrearEmpresa alCerrar={() => setNueva(false)} />}
      {abierto?.accion === 'editar' && <EditarEmpresa e={abierto.e} alCerrar={() => setAbierto(null)} />}
      {abierto?.accion === 'estado' && <CambiarEstadoEmpresa e={abierto.e} alCerrar={() => setAbierto(null)} />}
    </Pagina>
  );
}
