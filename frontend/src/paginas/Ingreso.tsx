// Pantalla de ingreso: usuario y contraseña, y el código de dos pasos si la persona lo activó.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Mensaje, textoError } from '../componentes/Mensaje';
import { useSesion } from '../sesion/Sesion';

export function Ingreso() {
  const { ingresar, verificar, salir, sesion, aviso } = useSesion();
  const pideCodigo = !!sesion?.verificacionPendiente;
  const [usuario, setUsuario] = useState('');
  const [clave, setClave] = useState('');
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const campoCodigo = useRef<HTMLInputElement>(null);

  useEffect(() => { document.title = 'Ingresar · QASO SYSTEM'; }, []);
  useEffect(() => {
    const conexion = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conexion?.saveData) return;
    const id = window.setTimeout(() => { void import('../panel/Graficas').catch(() => undefined); }, 300);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => { if (pideCodigo) campoCodigo.current?.focus(); }, [pideCodigo]);

  async function alIngresar(e: FormEvent) {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      await ingresar(usuario.trim(), clave);
      setClave('');
    } catch (err) {
      setError(textoError(err));
    } finally {
      setEnviando(false);
    }
  }

  async function alVerificar(e: FormEvent) {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      await verificar(codigo.trim());
    } catch (err) {
      setError(textoError(err));
      setCodigo('');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="ingreso">
      <div className="ingreso-marca" aria-hidden="true">
        <span className="ingreso-franja" />
      </div>
      <div className="ingreso-tarjeta">
        <h1 className="ingreso-titulo">QASO SYSTEM</h1>
        <p className="ingreso-sub">Control de inventario</p>

        {!pideCodigo ? (
          <form onSubmit={alIngresar} noValidate={false}>
            <div className="campo">
              <label htmlFor="ingreso-usuario">Usuario</label>
              <input id="ingreso-usuario" value={usuario} onChange={(e) => setUsuario(e.target.value)} autoComplete="username"
                autoCapitalize="none" spellCheck={false} required autoFocus />
            </div>
            <div className="campo">
              <label htmlFor="ingreso-clave">Contraseña</label>
              <input id="ingreso-clave" type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="current-password" required />
            </div>
            <button type="submit" className="boton boton-principal boton-bloque" disabled={enviando}>
              {enviando ? 'Ingresando…' : 'Ingresar'}
            </button>
          </form>
        ) : (
          <form onSubmit={alVerificar}>
            <p className="ingreso-ayuda">
              Hola, {sesion?.nombre}. Escriba el código de 6 números que muestra la aplicación de códigos de su celular.
            </p>
            <div className="campo">
              <label htmlFor="ingreso-codigo">Código de verificación</label>
              <input id="ingreso-codigo" ref={campoCodigo} value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" required className="campo-codigo" />
            </div>
            <button type="submit" className="boton boton-principal boton-bloque" disabled={enviando || codigo.length !== 6}>
              {enviando ? 'Verificando…' : 'Verificar'}
            </button>
            <button type="button" className="boton boton-texto boton-bloque" onClick={() => void salir()}>Usar otra cuenta</button>
          </form>
        )}

        <div className="ingreso-mensajes">
          {error && <Mensaje tipo="error">{error}</Mensaje>}
          {!error && aviso && <Mensaje tipo="aviso">{aviso}</Mensaje>}
        </div>
      </div>
    </main>
  );
}
