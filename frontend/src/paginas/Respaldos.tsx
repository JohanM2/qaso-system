// Respaldos completos de la base de datos (solo el operador de la plataforma).
// Un respaldo completo tiene los datos de todas las empresas; cada empresa exporta los suyos desde Configuración.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, descargarDeApi } from '../api/cliente';
import { claves } from '../api/consultas';
import type { Respaldo } from '../api/tipos';
import { useAvisos } from '../componentes/Avisos';
import { Cargando, Mensaje, textoError, type TipoMensaje } from '../componentes/Mensaje';
import { Bloque, Pagina } from '../componentes/Pagina';
import { fmtBytes } from '../util/formato';

export function Respaldos() {
  const avisar = useAvisos();
  const cliente = useQueryClient();
  const [estado, setEstado] = useState<{ tipo: TipoMensaje; texto: string } | null>(null);
  const [creando, setCreando] = useState(false);
  const respaldos = useQuery({ queryKey: claves.respaldos, queryFn: async () => (await api.get<{ respaldos: Respaldo[] }>('/respaldos')).respaldos });

  async function crear() {
    setCreando(true);
    setEstado({ tipo: 'info', texto: 'Creando respaldo…' });
    try {
      const r = await api.post<{ mensaje: string; filas: number }>('/respaldos');
      setEstado({ tipo: 'exito', texto: `${r.mensaje} Contiene ${r.filas} filas.` });
      await cliente.invalidateQueries({ queryKey: claves.respaldos });
    } catch (e) {
      setEstado({ tipo: 'error', texto: textoError(e) });
    } finally {
      setCreando(false);
    }
  }

  async function descargar(archivo: string) {
    try { await descargarDeApi('/respaldos/' + encodeURIComponent(archivo), archivo); avisar('Descarga iniciada: ' + archivo); }
    catch (e) { avisar(textoError(e), 'error'); }
  }

  return (
    <Pagina titulo="Respaldos" descripcion="Copias completas de la base de datos, con los datos de todas las empresas.">
      <Bloque titulo="Respaldos completos">
        <p className="texto-ayuda">
          Un respaldo es una copia completa de la base de datos que se guarda en el servidor con su huella SHA-256.
          Se puede crear uno por minuto. Para restaurarlo se usa el comando de consola del servidor.
        </p>
        <div className="acciones"><button type="button" className="boton boton-principal" onClick={() => void crear()} disabled={creando}>Crear respaldo</button></div>
        <div aria-live="polite">{estado && <Mensaje tipo={estado.tipo}>{estado.texto}</Mensaje>}</div>
        {respaldos.isPending ? <Cargando /> : respaldos.isError ? <Mensaje tipo="error">{textoError(respaldos.error)}</Mensaje> : respaldos.data.length === 0 ? (
          <p className="texto-ayuda">Todavía no hay respaldos guardados.</p>
        ) : (
          <div className="tabla-marco" role="region" aria-label="Respaldos guardados" tabIndex={0}>
            <table className="tabla tabla-apilable" id="tabla-respaldos">
              <caption className="solo-lectores">Respaldos guardados en el servidor</caption>
              <thead><tr><th scope="col">Archivo</th><th scope="col" className="num">Tamaño</th><th scope="col">Huella SHA-256</th><th scope="col">Acción</th></tr></thead>
              <tbody>
                {respaldos.data.map((r) => (
                  <tr key={r.archivo}>
                    <td data-etiqueta="Archivo" className="celda-codigo">{r.archivo}</td>
                    <td data-etiqueta="Tamaño" className="num">{fmtBytes(r.bytes)}</td>
                    <td data-etiqueta="Huella" className="huella" title={r.huella}>{r.huella.slice(0, 16)}…</td>
                    <td data-etiqueta="Acción"><button type="button" className="boton boton-secundario boton-chico" onClick={() => void descargar(r.archivo)}>Descargar</button></td>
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
