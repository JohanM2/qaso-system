// Gestión de usuarios (solo ADMIN): crear, editar en la misma fila y restablecer los dos pasos.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/cliente';
import { claves } from '../api/consultas';
import type { Rol, Usuario } from '../api/tipos';
import { useFilaElegida } from '../busqueda/direccion';
import { BarraLista, CajaBuscar, ResultadoLista, useFiltrosDireccion } from '../busqueda/Filtros';
import { useAvisos } from '../componentes/Avisos';
import { coincideOpcion } from '../componentes/SelectorBusqueda';
import { Cargando, Mensaje, textoError, type TipoMensaje } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { ROLES } from '../util/formato';
import { useSesion } from '../sesion/Sesion';
import { useBodega } from '../bodega/BodegaActual';

const usePredeterminada = () => ({ predeterminada: useSesion().sesion?.bodegaPredeterminada ?? 'PRINCIPAL' });

type Estado = { tipo: TipoMensaje; texto: string } | null;
const OPCIONES_ROL: Rol[] = ['CONSULTA', 'BODEGA', 'ADMIN'];

/** Casillas con las bodegas donde puede registrar un usuario BODEGA. */
function CasillasBodegas({ seleccion, alCambiar, idBase, leyenda }: { seleccion: string[]; alCambiar(v: string[]): void; idBase: string; leyenda: string }) {
  const { bodegas } = useBodega();
  const visibles = bodegas.filter((b) => b.activo || seleccion.includes(b.codigo));
  return (
    <fieldset className="casillas-bodegas">
      <legend className="solo-lectores">{leyenda}</legend>
      {visibles.map((b) => (
        <label key={b.codigo} className="casilla" htmlFor={`${idBase}-${b.codigo}`}>
          <input id={`${idBase}-${b.codigo}`} type="checkbox" checked={seleccion.includes(b.codigo)}
            onChange={(e) => alCambiar(e.target.checked ? [...seleccion, b.codigo] : seleccion.filter((x) => x !== b.codigo))} />
          {b.nombre}{!b.activo && ' (inactiva)'}
        </label>
      ))}
    </fieldset>
  );
}

function FilaUsuario({ u, alMensaje, elegida = false }: { u: Usuario; alMensaje(e: Estado): void; elegida?: boolean }) {
  const { sesion } = useSesion();
  const cliente = useQueryClient();
  const [nombre, setNombre] = useState(u.nombre);
  const [rol, setRol] = useState<Rol>(u.rol);
  const [activo, setActivo] = useState(u.activo);
  const [clave, setClave] = useState('');
  const [bodegas, setBodegas] = useState<string[]>(u.bodegas ?? []);
  const [enviando, setEnviando] = useState(false);
  const { predeterminada } = usePredeterminada();
  useEffect(() => { setNombre(u.nombre); setRol(u.rol); setActivo(u.activo); setBodegas(u.bodegas ?? []); }, [u]);
  // Al pasar a BODEGA sin bodegas, se propone la predeterminada
  useEffect(() => { if (rol === 'BODEGA') setBodegas((b) => (b.length ? b : [predeterminada])); }, [rol, predeterminada]);
  const id = (c: string) => `u-${c}-${u.usuario}`;

  async function guardar() {
    setEnviando(true);
    try {
      const r = await api.put<{ mensaje: string }>('/usuarios/' + encodeURIComponent(u.usuario), { nombre: nombre.trim(), rol, activo, ...(clave ? { clave } : {}), ...(rol === 'BODEGA' ? { bodegas } : {}) });
      alMensaje({ tipo: 'exito', texto: `${u.usuario}: ${r.mensaje}` });
      setClave('');
      await cliente.invalidateQueries({ queryKey: claves.usuarios });
    } catch (e) {
      alMensaje({ tipo: 'error', texto: `${u.usuario}: ${textoError(e)}` });
    } finally {
      setEnviando(false);
    }
  }

  async function restablecerDosPasos() {
    try {
      const r = await api.delete<{ mensaje: string }>('/usuarios/' + encodeURIComponent(u.usuario) + '/dos-pasos');
      alMensaje({ tipo: 'exito', texto: `${u.usuario}: ${r.mensaje}` });
      await cliente.invalidateQueries({ queryKey: claves.usuarios });
    } catch (e) {
      alMensaje({ tipo: 'error', texto: textoError(e) });
    }
  }

  return (
    <tr data-usuario={u.usuario} className={elegida ? 'fila-elegida' : undefined}>
      <th scope="row" data-etiqueta="Usuario">{u.usuario}{u.usuario === sesion?.usuario && <span className="texto-ayuda"> (usted)</span>}</th>
      <td data-etiqueta="Nombre"><label className="solo-lectores" htmlFor={id('nombre')}>Nombre de {u.usuario}</label>
        <input id={id('nombre')} value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={100} /></td>
      <td data-etiqueta="Rol"><label className="solo-lectores" htmlFor={id('rol')}>Rol de {u.usuario}</label>
        <select id={id('rol')} value={rol} onChange={(e) => setRol(e.target.value as Rol)}>{OPCIONES_ROL.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}</select></td>
      <td data-etiqueta="Activo"><label className="solo-lectores" htmlFor={id('activo')}>¿{u.usuario} está activo?</label>
        <select id={id('activo')} value={activo ? 'SI' : 'NO'} onChange={(e) => setActivo(e.target.value === 'SI')}><option value="SI">Sí</option><option value="NO">No</option></select></td>
      <td data-etiqueta="Bodegas">{rol === 'BODEGA'
        ? <CasillasBodegas seleccion={bodegas} alCambiar={setBodegas} idBase={id('bodega')} leyenda={`Bodegas de ${u.usuario}`} />
        : <span className="texto-ayuda">Todas</span>}</td>
      <td data-etiqueta="Nueva contraseña"><label className="solo-lectores" htmlFor={id('clave')}>Nueva contraseña para {u.usuario}</label>
        <input id={id('clave')} type="password" value={clave} onChange={(e) => setClave(e.target.value)} placeholder="(sin cambios)" autoComplete="new-password" /></td>
      <td data-etiqueta="Dos pasos">{u.dosPasosActiva
        ? <button type="button" className="boton boton-texto boton-chico" onClick={() => void restablecerDosPasos()} title="Para cuando la persona perdió el celular">Activa: restablecer</button>
        : 'No'}</td>
      <td data-etiqueta="Último acceso">{u.ultimoAcceso || '—'}</td>
      <td data-etiqueta="Acción"><button type="button" className="boton boton-principal boton-chico" onClick={() => void guardar()} disabled={enviando}>Guardar</button></td>
    </tr>
  );
}

export function Usuarios() {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const q = useQuery({ queryKey: claves.usuarios, queryFn: async () => (await api.get<{ usuarios: Usuario[] }>('/usuarios')).usuarios });
  const { predeterminada } = usePredeterminada();
  const [nuevo, setNuevo] = useState({ usuario: '', nombre: '', rol: 'CONSULTA' as Rol, clave: '' });
  const [bodegasNuevo, setBodegasNuevo] = useState<string[]>([predeterminada]);
  const [estado, setEstado] = useState<Estado>(null);
  // El buscador lleva a la fila de un usuario (?usuario=ana)
  const elegido = useFilaElegida('usuario', 'data-usuario', q.isSuccess);
  // «Buscar» por usuario o nombre (en el navegador: la lista ya está completa)
  const { filtros: f, cambiar, quitar } = useFiltrosDireccion({ texto: '' });
  const visibles = (q.data ?? []).filter((u) => coincideOpcion({ valor: u.usuario, texto: u.usuario, detalle: u.nombre }, f.texto));

  async function crear(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api.post<{ mensaje: string }>('/usuarios', { ...nuevo, usuario: nuevo.usuario.trim(), nombre: nuevo.nombre.trim(), activo: true, ...(nuevo.rol === 'BODEGA' ? { bodegas: bodegasNuevo } : {}) });
      setEstado({ tipo: 'exito', texto: r.mensaje });
      avisar(r.mensaje);
      setNuevo({ usuario: '', nombre: '', rol: 'CONSULTA', clave: '' });
      setBodegasNuevo([predeterminada]);
      await cliente.invalidateQueries({ queryKey: claves.bodegas });
      await cliente.invalidateQueries({ queryKey: claves.usuarios });
    } catch (err) {
      setEstado({ tipo: 'error', texto: textoError(err) });
    }
  }

  return (
    <Pagina titulo="Usuarios" guia="usuarios" descripcion="Cree una cuenta para cada persona y cambie su [[rol|rol]], su estado o su contraseña. Siempre deben quedar al menos 2 administradores activos.">
      <Bloque titulo="Roles">
        <dl className="roles">
          <div><dt>Administrador</dt><dd>Puede hacer todo: también ajustes de inventario, usuarios, auditoría y configuración.</dd></div>
          <div><dt>Bodega</dt><dd>Registra productos, entradas, salidas y traslados en las bodegas que tiene asignadas, y descarga el stock.</dd></div>
          <div><dt>Consulta</dt><dd>Solo mira: el panel, el inventario, los reportes y las búsquedas.</dd></div>
        </dl>
      </Bloque>

      <Bloque titulo="Nuevo usuario">
        <form onSubmit={crear} className="formulario">
          <div className="rejilla">
            <Campo etiqueta="Usuario" id="nu-usuario" ayuda="Con lo que la persona entra, por ejemplo juan.perez: de 3 a 30 letras minúsculas, números, puntos o guiones.">
              <input id="nu-usuario" value={nuevo.usuario} onChange={(e) => setNuevo({ ...nuevo, usuario: e.target.value })} placeholder="juan.perez"
                autoComplete="off" autoCapitalize="none" spellCheck={false} required aria-describedby="nu-usuario-ayuda" />
            </Campo>
            <Campo etiqueta="Nombre completo" id="nu-nombre">
              <input id="nu-nombre" value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} autoComplete="off" required />
            </Campo>
            <Campo etiqueta="Rol" id="nu-rol">
              <select id="nu-rol" value={nuevo.rol} onChange={(e) => setNuevo({ ...nuevo, rol: e.target.value as Rol })}>{OPCIONES_ROL.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}</select>
            </Campo>
            <Campo etiqueta="Contraseña inicial" id="nu-clave" ayuda="Al menos 8 letras, números o signos. Désela a la persona en privado.">
              <input id="nu-clave" type="password" value={nuevo.clave} onChange={(e) => setNuevo({ ...nuevo, clave: e.target.value })} minLength={8} autoComplete="new-password" required aria-describedby="nu-clave-ayuda" />
            </Campo>
          </div>
          {nuevo.rol === 'BODEGA' && (
            <div className="campo">
              <span className="campo-etiqueta" id="nu-bodegas-titulo">Bodegas donde registra</span>
              <CasillasBodegas seleccion={bodegasNuevo} alCambiar={setBodegasNuevo} idBase="nu-bodega" leyenda="Bodegas donde registra el nuevo usuario" />
            </div>
          )}
          <div className="acciones"><button type="submit" className="boton boton-principal">Crear usuario</button></div>
        </form>
      </Bloque>

      <div aria-live="polite">{estado && <Mensaje tipo={estado.tipo}>{estado.texto}</Mensaje>}</div>

      <Bloque titulo="Usuarios registrados" acciones={<button type="button" className="boton boton-secundario boton-chico" onClick={() => void q.refetch()}>Actualizar lista</button>}>
        <BarraLista hayFiltros={f.texto !== ''} alQuitar={quitar}
          buscar={<CajaBuscar id="usu-texto" valor={f.texto} alCambiar={(texto) => cambiar({ texto })} ejemplo="Usuario o nombre"
            queBusca="Busca por el usuario o el nombre de la persona." />} />
        {q.isPending ? <Cargando texto="Cargando usuarios…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
          <ResultadoLista cantidad={visibles.length} singular="usuario" plural="usuarios" texto={f.texto} sugerencias={[]}
            queBusca="el usuario o el nombre" alQuitar={quitar} vacio={null} />
        )}
        {q.isSuccess && visibles.length > 0 && (
          <div className="tabla-marco" role="region" aria-label="Usuarios registrados" tabIndex={0}>
            <table className="tabla tabla-apilable tabla-usuarios">
              <caption className="solo-lectores">Usuarios registrados</caption>
              <thead><tr><th scope="col">Usuario</th><th scope="col">Nombre</th><th scope="col">Rol</th><th scope="col">Activo</th><th scope="col">Bodegas</th><th scope="col">Nueva contraseña</th>
                <th scope="col">Dos pasos</th><th scope="col">Último acceso</th><th scope="col">Acción</th></tr></thead>
              <tbody>{visibles.map((u) => <FilaUsuario key={u.usuario} u={u} alMensaje={setEstado} elegida={u.usuario === elegido} />)}</tbody>
            </table>
          </div>
        )}
      </Bloque>
    </Pagina>
  );
}
