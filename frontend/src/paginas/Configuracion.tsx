// Configuración (solo ADMIN): verificar el sistema, validar la integridad y exportar los datos de la empresa.
// El respaldo completo tiene los datos de todas las empresas y lo hace el operador de la plataforma;
// aquí el ADMIN descarga en cambio todos los datos de su empresa.
import { useState } from 'react';
import { api, descargarDeApi } from '../api/cliente';
import { useInvalidarInventario } from '../api/consultas';
import type { Integridad } from '../api/tipos';
import { Mensaje, textoError, type TipoMensaje } from '../componentes/Mensaje';
import { Bloque, Pagina } from '../componentes/Pagina';

type Estado = { tipo: TipoMensaje; texto: string } | null;

export function Configuracion() {
  const invalidar = useInvalidarInventario();
  const [verificacion, setVerificacion] = useState<Estado>(null);
  const [integridad, setIntegridad] = useState<Integridad | null>(null);
  const [errorIntegridad, setErrorIntegridad] = useState('');
  const [estadoExportacion, setEstadoExportacion] = useState<Estado>(null);
  const [exportando, setExportando] = useState(false);

  async function verificar() {
    try {
      const r = await api.post<{ mensaje: string }>('/sistema/verificacion');
      setVerificacion({ tipo: 'exito', texto: r.mensaje });
      await invalidar();
    } catch (e) { setVerificacion({ tipo: 'error', texto: textoError(e) }); }
  }

  async function validar() {
    setErrorIntegridad('');
    try { setIntegridad(await api.get<Integridad>('/sistema/integridad')); }
    catch (e) { setErrorIntegridad(textoError(e)); }
  }

  async function exportar() {
    setExportando(true);
    setEstadoExportacion({ tipo: 'info', texto: 'Preparando el archivo…' });
    try {
      const archivo = await descargarDeApi('/empresa/exportacion', 'exportacion_empresa.json.gz');
      setEstadoExportacion({ tipo: 'exito', texto: `Archivo descargado: ${archivo}.` });
    } catch (e) {
      setEstadoExportacion({ tipo: 'error', texto: textoError(e) });
    } finally {
      setExportando(false);
    }
  }

  return (
    <Pagina titulo="Configuración" guia="configuracion" descripcion="Herramientas para revisar y descargar los datos de su empresa.">
      <Bloque titulo="Verificar el sistema">
        <p className="texto-ayuda">Comprueba que la aplicación responde. Si no hay unidades ni grupos, crea los de siempre. No cambia los datos que ya existen.</p>
        <div className="acciones"><button type="button" className="boton boton-principal" onClick={() => void verificar()}>Verificar el sistema</button></div>
        {verificacion && <Mensaje tipo={verificacion.tipo}>{verificacion.texto}</Mensaje>}
      </Bloque>

      <Bloque titulo="Revisión de los datos">
        <p className="texto-ayuda">Comprueba que el stock y las compras cuadren, que la aplicación esté actualizada y que haya al menos dos administradores activos.</p>
        <div className="acciones"><button type="button" className="boton boton-principal" onClick={() => void validar()}>Revisar los datos</button></div>
        <div aria-live="polite" id="resultado-integridad">
          {errorIntegridad && <Mensaje tipo="error">{errorIntegridad}</Mensaje>}
          {integridad && integridad.errores.length === 0 && integridad.avisos.length === 0 && <Mensaje tipo="exito">Todo cuadra: no se encontraron problemas.</Mensaje>}
          {integridad && integridad.errores.length > 0 && (
            <Mensaje tipo="error"><strong>Problemas que hay que corregir:</strong><ul>{integridad.errores.map((e) => <li key={e}>{e}</li>)}</ul></Mensaje>
          )}
          {integridad && integridad.avisos.length > 0 && (
            <Mensaje tipo="aviso"><strong>Recomendaciones:</strong><ul>{integridad.avisos.map((e) => <li key={e}>{e}</li>)}</ul></Mensaje>
          )}
        </div>
      </Bloque>

      <Bloque titulo="Descargar los datos de la empresa">
        <p className="texto-ayuda">
          Descarga un archivo comprimido con todos los datos de su empresa: productos, movimientos, bodegas, traslados,
          compras, usuarios y auditoría. No incluye contraseñas. Se puede descargar una vez por minuto.
          La copia de seguridad de toda la aplicación la hace el operador de la plataforma.
        </p>
        <div className="acciones"><button type="button" className="boton boton-principal" onClick={() => void exportar()} disabled={exportando}>Descargar los datos</button></div>
        <div aria-live="polite">{estadoExportacion && <Mensaje tipo={estadoExportacion.tipo}>{estadoExportacion.texto}</Mensaje>}</div>
      </Bloque>
    </Pagina>
  );
}
