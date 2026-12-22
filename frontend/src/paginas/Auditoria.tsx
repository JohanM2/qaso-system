// Auditoría: quién hizo qué y cuándo, con filtros y exportación CSV.
// El ADMIN ve la de su empresa; el operador de la plataforma, la de la plataforma (con la columna Empresa).
// «Buscar» (usuario, acción, objeto y detalle) y las fechas con un toque a la
// vista; la acción y el usuario en «Más filtros». Los filtros quedan en la dirección y la lista cambia sola.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, guardarArchivo } from '../api/cliente';
import { claves } from '../api/consultas';
import type { Auditoria as DatosAuditoria, Usuario } from '../api/tipos';
import { leerPeriodo, rangoDe } from '../busqueda/fechas';
import { BarraLista, CajaBuscar, FechasRapidas, ResultadoLista, useFiltrosDireccion } from '../busqueda/Filtros';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { SelectorBusqueda } from '../componentes/SelectorBusqueda';
import { armarCsv, fechaIso } from '../util/formato';

const ALERTA = /fallido|bloqueada|denegado/i;

export function Auditoria({ plataforma = false }: { plataforma?: boolean }) {
  const avisar = useAvisos();
  const { filtros: f, cambiar, quitar } = useFiltrosDireccion({ texto: '', periodo: '30', desde: '', hasta: '', accion: '', usuario: '' });
  const periodo = leerPeriodo(f.periodo, '30');
  const rango = rangoDe(periodo, f.desde, f.hasta);
  const usuario = f.usuario.trim();
  // El ADMIN elige el usuario de la lista de su empresa (exacto); el operador de la plataforma escribe una parte
  const consulta = { texto: f.texto, desde: rango.desde, hasta: rango.hasta, accion: f.accion, usuario, ...(usuario && !plataforma ? { exacto: 'true' } : {}) };
  const ruta = plataforma ? '/plataforma/auditoria' : '/auditoria';
  const q = useQuery({ queryKey: ['auditoria', ruta, consulta], queryFn: () => api.get<DatosAuditoria>(ruta, consulta), placeholderData: keepPreviousData });
  const usuarios = useQuery({
    queryKey: claves.usuarios, enabled: !plataforma,
    queryFn: async () => (await api.get<{ usuarios: Usuario[] }>('/usuarios')).usuarios
  });
  const [acciones, setAcciones] = useState<string[]>([]);
  if (q.data && acciones.length === 0) setAcciones(q.data.acciones);
  const sugerencias = [
    periodo !== '30' && 'elija otras fechas', f.accion && 'quite el filtro de acción', usuario && 'quite el filtro de usuario'
  ].filter((x): x is string => !!x);

  function exportar() {
    const filas = q.data?.filas ?? [];
    if (filas.length === 0) { avisar('No hay registros que descargar. Elija otras fechas o quite los filtros.', 'aviso'); return; }
    const csv = plataforma
      ? armarCsv(['Fecha', 'Empresa', 'Usuario', 'Rol', 'Acción', 'Objeto', 'Detalle', 'IP'],
        filas.map((x) => [x.fecha, x.empresa ?? '', x.usuario, x.rol, x.accion, x.objeto, x.detalle, x.ip]))
      : armarCsv(['Fecha', 'Usuario', 'Rol', 'Acción', 'Objeto', 'Detalle', 'IP'], filas.map((x) => [x.fecha, x.usuario, x.rol, x.accion, x.objeto, x.detalle, x.ip]));
    guardarArchivo(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `Auditoria_${plataforma ? 'plataforma_' : ''}${fechaIso()}.csv`);
  }

  return (
    <Pagina titulo={plataforma ? 'Auditoría de la plataforma' : 'Auditoría'}
      descripcion={plataforma
        ? 'Lo que hicieron los operadores en cada empresa, los respaldos completos y los intentos de ingreso con usuarios que no existen. No incluye la actividad interna de las empresas.'
        : 'Quién hizo qué y cuándo en su empresa. Nadie puede cambiar ni borrar estos registros.'}
      guia={plataforma ? undefined : 'auditoria'}>
      <Bloque>
        <form className="formulario" onSubmit={(e) => { e.preventDefault(); void q.refetch(); }}>
          <BarraLista hayFiltros={sugerencias.length > 0 || f.texto !== ''} alQuitar={quitar}
            elegidosPlegados={[f.accion, usuario].filter(Boolean).length}
            buscar={<CajaBuscar id="aud-texto" valor={f.texto} alCambiar={(texto) => cambiar({ texto })} ejemplo="Usuario, acción, documento o producto"
              queBusca="Busca en el usuario, la acción, el objeto y el detalle de cada registro." />}
            visibles={
              <FechasRapidas id="aud-fechas" leyenda="Fechas" periodo={periodo} desde={f.desde} hasta={f.hasta} max={fechaIso()}
                alCambiar={(x) => cambiar({ periodo: x.periodo, desde: x.desde, hasta: x.hasta })} />
            }
            plegados={<>
              <Campo etiqueta="Acción" id="aud-accion">
                <select id="aud-accion" value={f.accion} onChange={(e) => cambiar({ accion: e.target.value })}>
                  <option value="">Todas</option>
                  {acciones.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </Campo>
              <Campo etiqueta="Usuario" id="aud-usuario">
                {plataforma
                  ? <input id="aud-usuario" value={f.usuario} onChange={(e) => cambiar({ usuario: e.target.value })} maxLength={30} placeholder="Todos" autoComplete="off" />
                  : <SelectorBusqueda id="aud-usuario" valor={f.usuario} alCambiar={(u) => cambiar({ usuario: u })} textoVacio="Todos" vacioElegible nombrePlural="usuarios" cargando={usuarios.isPending}
                    opciones={(usuarios.data ?? []).map((u) => ({ valor: u.usuario, texto: u.usuario, detalle: u.nombre, inactiva: !u.activo }))} />}
              </Campo>
            </>} />
          <div className="acciones">
            <button type="submit" className="boton boton-principal">Consultar</button>
            <button type="button" className="boton boton-secundario" onClick={exportar}>Descargar para Excel</button>
          </div>
        </form>
        {q.isPending ? <Cargando texto="Consultando auditoría…" /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
          <ResultadoLista cantidad={q.data.filas.length} singular="registro" plural="registros" limite={q.data.hayMas ? q.data.filas.length : undefined}
            texto={f.texto} sugerencias={sugerencias} queBusca="un usuario, una acción o un documento" alQuitar={quitar}
            vacio={<Mensaje tipo="aviso">No hay registros en estas fechas. Elija otras fechas.</Mensaje>} />
        )}
        {q.data && q.data.filas.length > 0 && (
          <div className="tabla-marco" role="region" aria-label="Registros de auditoría" tabIndex={0}>
            <table className="tabla tabla-apilable" id="tabla-auditoria">
              <thead><tr><th scope="col">Fecha</th>{plataforma && <th scope="col">Empresa</th>}<th scope="col">Usuario</th><th scope="col">Rol</th>
                <th scope="col">Acción</th><th scope="col">Objeto</th><th scope="col">Detalle</th><th scope="col">IP</th></tr></thead>
              <tbody>
                {q.data.filas.map((x, i) => (
                  <tr key={i}>
                    <td data-etiqueta="Fecha" className="sin-corte">{x.fecha}</td>
                    {plataforma && <td data-etiqueta="Empresa">{x.empresa || '—'}</td>}
                    <td data-etiqueta="Usuario">{x.usuario}</td>
                    <td data-etiqueta="Rol">{x.rol}</td>
                    <td data-etiqueta="Acción" className={ALERTA.test(x.accion) ? 'texto-salida' : ''}>{x.accion}</td>
                    <td data-etiqueta="Objeto">{x.objeto}</td>
                    <td data-etiqueta="Detalle">{x.detalle}</td>
                    <td data-etiqueta="IP">{x.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Bloque>
    </Pagina>
  );
}
