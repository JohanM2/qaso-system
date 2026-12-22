// Mi cuenta: cambiar la contraseña y configurar la verificación en dos pasos (opcional; obligatoria para PLATAFORMA).
import { useState, type FormEvent } from 'react';
import { api } from '../api/cliente';
import { Mensaje, textoError, type TipoMensaje } from '../componentes/Mensaje';
import { Bloque, Campo, Pagina } from '../componentes/Pagina';
import { ROLES } from '../util/formato';
import { useSesion } from '../sesion/Sesion';

type Estado = { tipo: TipoMensaje; texto: string } | null;

/** Formulario de cambio de contraseña. «alCambiar» se llama después de un cambio correcto. */
export function CambiarClave({ alCambiar, titulo = 'Cambiar contraseña' }: { alCambiar?: () => Promise<void>; titulo?: string }) {
  const [actual, setActual] = useState('');
  const [nueva, setNueva] = useState('');
  const [confirmar, setConfirmar] = useState('');
  const [estado, setEstado] = useState<Estado>(null);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (nueva !== confirmar) { setEstado({ tipo: 'error', texto: 'La confirmación no coincide con la nueva contraseña.' }); return; }
    setEnviando(true);
    try {
      const r = await api.put<{ mensaje: string }>('/cuenta/clave', { claveActual: actual, claveNueva: nueva });
      setEstado({ tipo: 'exito', texto: r.mensaje + ' Las demás sesiones abiertas se cerraron.' });
      setActual(''); setNueva(''); setConfirmar('');
      await alCambiar?.();
    } catch (err) {
      setEstado({ tipo: 'error', texto: textoError(err) });
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Bloque titulo={titulo}>
      <form onSubmit={enviar} className="formulario">
        <div className="rejilla">
          <Campo etiqueta="Contraseña actual" id="clave-actual">
            <input id="clave-actual" type="password" value={actual} onChange={(e) => setActual(e.target.value)} autoComplete="current-password" required />
          </Campo>
          <Campo etiqueta="Nueva contraseña" id="clave-nueva" ayuda="De 8 a 128 letras, números o signos. Mejor una frase larga que no use en otras páginas.">
            <input id="clave-nueva" type="password" value={nueva} onChange={(e) => setNueva(e.target.value)} autoComplete="new-password"
              minLength={8} maxLength={128} required aria-describedby="clave-nueva-ayuda" />
          </Campo>
          <Campo etiqueta="Confirmar nueva contraseña" id="clave-confirmar">
            <input id="clave-confirmar" type="password" value={confirmar} onChange={(e) => setConfirmar(e.target.value)} autoComplete="new-password" minLength={8} required />
          </Campo>
        </div>
        <div className="acciones">
          <button type="submit" className="boton boton-principal" disabled={enviando}>Actualizar contraseña</button>
        </div>
      </form>
      {estado && <Mensaje tipo={estado.tipo}>{estado.texto}</Mensaje>}
    </Bloque>
  );
}

/** Verificación en dos pasos: opcional para los roles de una empresa y obligatoria para PLATAFORMA. */
export function DosPasos({ titulo = 'Verificación en dos pasos' }: { titulo?: string }) {
  const { sesion, actualizar } = useSesion();
  const [config, setConfig] = useState<{ secreto: string; qr: string } | null>(null);
  const [codigo, setCodigo] = useState('');
  const [clave, setClave] = useState('');
  const [estado, setEstado] = useState<Estado>(null);
  const activa = !!sesion?.dosPasosActiva;
  const obligatoria = !!sesion?.dosPasosObligatoria;

  async function iniciar() {
    setEstado(null);
    try { setConfig(await api.post<{ secreto: string; qr: string }>('/cuenta/dos-pasos')); }
    catch (err) { setEstado({ tipo: 'error', texto: textoError(err) }); }
  }

  async function activar(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api.post<{ mensaje: string }>('/cuenta/dos-pasos/activacion', { codigo });
      setConfig(null); setCodigo('');
      await actualizar();
      setEstado({ tipo: 'exito', texto: r.mensaje });
    } catch (err) {
      setEstado({ tipo: 'error', texto: textoError(err) });
      setCodigo('');
    }
  }

  async function desactivar(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api.delete<{ mensaje: string }>('/cuenta/dos-pasos', { clave });
      setClave('');
      await actualizar();
      setEstado({ tipo: 'exito', texto: r.mensaje });
    } catch (err) {
      setEstado({ tipo: 'error', texto: textoError(err) });
    }
  }

  return (
    <Bloque titulo={titulo}>
      <p className="texto-ayuda">
        {obligatoria
          ? 'Es obligatoria para su rol, porque tiene acceso a todas las empresas. Al iniciar sesión se le pedirá, además de la contraseña, '
          : 'Es opcional. Si la activa, al iniciar sesión se le pedirá, además de la contraseña, '}
        un código de 6 números que le da una aplicación de códigos en su celular (Google Authenticator, Microsoft Authenticator u otra).
      </p>
      <p>Estado: <strong>{activa ? 'activa' : 'desactivada'}</strong></p>

      {!activa && !config && <button type="button" className="boton boton-principal" onClick={() => void iniciar()}>Activar verificación en dos pasos</button>}

      {!activa && config && (
        <form onSubmit={activar} className="dos-pasos-configurar">
          <ol className="pasos">
            <li>Instale en su celular una aplicación de códigos (por ejemplo, Google Authenticator), ábrala y escanee este código QR.
              <img src={config.qr} alt="Código QR para agregar QASO SYSTEM a la aplicación de códigos" className="dos-pasos-qr" width={180} height={180} />
              <span className="texto-ayuda">Si no puede escanearlo, escriba esta clave: <code className="clave-secreta">{config.secreto}</code></span>
            </li>
            <li>
              <Campo etiqueta="Escriba el código de 6 dígitos que muestra la aplicación" id="codigo-activar">
                <input id="codigo-activar" value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric"
                  autoComplete="one-time-code" required className="campo-codigo" />
              </Campo>
            </li>
          </ol>
          <div className="acciones">
            <button type="submit" className="boton boton-principal" disabled={codigo.length !== 6}>Confirmar y activar</button>
            <button type="button" className="boton boton-secundario" onClick={() => setConfig(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {activa && obligatoria && (
        <p className="texto-ayuda">
          No se puede desactivar porque es obligatoria para su rol. Si cambia de celular, pida al soporte técnico que la restablezca.
        </p>
      )}

      {activa && !obligatoria && (
        <form onSubmit={desactivar} className="formulario">
          <div className="rejilla">
            <Campo etiqueta="Contraseña actual (para desactivarla)" id="clave-desactivar">
              <input id="clave-desactivar" type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="current-password" required />
            </Campo>
          </div>
          <div className="acciones">
            <button type="submit" className="boton boton-peligro">Desactivar verificación en dos pasos</button>
          </div>
        </form>
      )}
      {estado && <Mensaje tipo={estado.tipo}>{estado.texto}</Mensaje>}
    </Bloque>
  );
}

export function MiCuenta() {
  const { sesion } = useSesion();
  const descripcion = sesion
    ? `${sesion.nombre}, usuario ${sesion.usuario}, rol ${ROLES[sesion.rol]}${sesion.empresa ? `, empresa ${sesion.empresa}` : ''}.` : undefined;
  return (
    <Pagina titulo="Mi cuenta" descripcion={descripcion} guia={sesion?.rol === 'PLATAFORMA' ? undefined : 'cuenta'}>
      <CambiarClave />
      <DosPasos />
    </Pagina>
  );
}
