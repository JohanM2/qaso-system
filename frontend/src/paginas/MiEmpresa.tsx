// Mi empresa (solo ADMIN): los datos de la empresa que aparecen en el menú y en las órdenes de compra impresas.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/cliente';
import { claves, invalidarInventario, useEmpresa } from '../api/consultas';
import type { ParametrosReposicion } from '../api/tipos';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { CamposEmpresa, EMPRESA_VACIA, recortarEmpresa, type DatosFormEmpresa } from '../empresa/CamposEmpresa';
import { useSesion } from '../sesion/Sesion';

/** Parámetros del pedido sugerido de la empresa. */
function ParametrosPedido({ actuales }: { actuales: ParametrosReposicion }) {
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const [nivel, setNivel] = useState(String(actuales.nivelServicio).replace('.', ','));
  const [revision, setRevision] = useState(String(actuales.diasRevision));
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      const r = await api.put<{ mensaje: string }>('/empresa/reposicion', { nivelServicio: nivel.trim(), diasRevision: revision.trim() });
      await invalidarInventario(cliente);
      await cliente.invalidateQueries({ queryKey: claves.empresa });
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Bloque titulo="Pedido sugerido">
      <form onSubmit={guardar} className="formulario" id="form-reposicion">
        <div className="rejilla">
          <Campo etiqueta="Nivel de servicio (%)" id="me-nivel" termino="nivel-servicio" ayuda="De 50 a 99,9. Más alto = se pide más, para que no se acabe.">
            <input id="me-nivel" inputMode="decimal" value={nivel} onChange={(e) => setNivel(e.target.value)} required aria-describedby="me-nivel-ayuda" />
          </Campo>
          <Campo etiqueta="Revisar el inventario cada (días)" id="me-revision" termino="revisar-cada" ayuda="De 1 a 90. Cada cuántos días le hace pedidos a los proveedores.">
            <input id="me-revision" type="number" min={1} max={90} step={1} value={revision} onChange={(e) => setRevision(e.target.value)} required aria-describedby="me-revision-ayuda" />
          </Campo>
        </div>
        {error && <Mensaje tipo="error">{error}</Mensaje>}
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Guardar datos del pedido</button>
          <Link to="/pedido-sugerido" className="boton boton-secundario">Ver el pedido sugerido</Link>
        </div>
      </form>
    </Bloque>
  );
}

export function MiEmpresa() {
  const q = useEmpresa();
  const { actualizar } = useSesion();
  const cliente = useQueryClient();
  const avisar = useAvisos();
  const [d, setD] = useState<DatosFormEmpresa>(EMPRESA_VACIA);
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (q.data) setD({ nombre: q.data.nombre, nit: q.data.nit, direccion: q.data.direccion, telefono: q.data.telefono, correo: q.data.correo });
  }, [q.data]);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      const r = await api.put<{ mensaje: string }>('/empresa', recortarEmpresa(d));
      await cliente.invalidateQueries({ queryKey: claves.empresa });
      await actualizar();
      avisar(r.mensaje);
    } catch (err) {
      setError(textoError(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Pagina titulo="Mi empresa" guia="empresa" descripcion="Los datos de su empresa. Salen en el menú y en las órdenes de compra impresas.">
      {q.isPending ? <Cargando /> : q.isError ? <Mensaje tipo="error">{textoError(q.error)}</Mensaje> : (
        <Bloque titulo="Datos de la empresa">
          <form onSubmit={guardar} className="formulario" id="form-empresa">
            <CamposEmpresa d={d} cambiar={setD} prefijo="me" />
            {error && <Mensaje tipo="error">{error}</Mensaje>}
            <div className="acciones"><button type="submit" className="boton boton-principal" disabled={enviando}>Guardar cambios</button></div>
          </form>
          <p className="texto-ayuda">Registrada el {q.data.creada}{q.data.actualizada && `; última modificación: ${q.data.actualizada}`}.</p>
        </Bloque>
      )}
      {q.data?.reposicion && <ParametrosPedido actuales={q.data.reposicion} />}
    </Pagina>
  );
}
