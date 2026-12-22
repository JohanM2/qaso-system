// Estado de la sesión: quién está conectado, su rol y si falta el código de dos pasos.
//
// todas las pestañas del navegador comparten la cookie de sesión. Si en una se sale o se entra con otra
// cuenta, las demás se ponen al día (y vacían los datos guardados del usuario anterior):
//   - al instante, por el canal «qaso-sesion» (BroadcastChannel), que avisa cada ingreso y cada salida;
//   - al volver a la pestaña (visibilitychange), por si el aviso no llegó (pestaña suspendida en el celular);
//   - y si el servidor responde 409 SESION_CAMBIADA: cada solicitud dice a nombre de quién se hace (X-Qaso-Usuario),
//     así una pestaña desactualizada nunca recibe ni cambia datos con la sesión de otro usuario.
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ErrorApi, EVENTO_SESION_CAMBIADA, EVENTO_SESION_EXPIRADA, fijarUsuarioPestana } from '../api/cliente';
import type { DatosSesion, Rol } from '../api/tipos';

interface ValorSesion {
  cargando: boolean;
  sesion: DatosSesion | null;
  /** Mensaje para la pantalla de ingreso (por ejemplo, "Su sesión expiró"). */
  aviso: string;
  ingresar(usuario: string, clave: string): Promise<DatosSesion>;
  verificar(codigo: string): Promise<DatosSesion>;
  salir(): Promise<void>;
  actualizar(): Promise<void>;
  puede(...roles: Rol[]): boolean;
}

const Contexto = createContext<ValorSesion | null>(null);
const CANAL = 'qaso-sesion';

/** Ya dentro, se piden los datos completos de la sesión (incluyen las bodegas donde registra). */
async function completa(r: DatosSesion): Promise<DatosSesion> {
  if (r.verificacionPendiente) return r;
  try { return await api.sesionActual<DatosSesion>(); } catch { return r; }
}

/** Lo que cambia la pantalla: el usuario, su rol y el estado de la verificación y de la contraseña. */
const huella = (s: DatosSesion | null) =>
  s ? [s.usuario, s.rol, s.verificacionPendiente, s.dosPasosActiva, s.debeCambiarClave, JSON.stringify(s.bodegas ?? [])].join('|') : '';

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const [sesion, setSesionEstado] = useState<DatosSesion | null>(null);
  const [cargando, setCargando] = useState(true);
  const [aviso, setAviso] = useState('');
  const cliente = useQueryClient();
  const actual = useRef<DatosSesion | null>(null);
  const canal = useRef<BroadcastChannel | null>(null);

  /** Cambia la sesión de la pestaña. El usuario de las solicitudes se fija ANTES de que se dibujen las pantallas nuevas. */
  const aplicar = useCallback((s: DatosSesion | null) => {
    if (s?.usuario !== actual.current?.usuario) cliente.clear();
    actual.current = s;
    fijarUsuarioPestana(s?.usuario ?? null);
    setSesionEstado(s);
  }, [cliente]);

  const avisarPestanas = () => { try { canal.current?.postMessage('cambio'); } catch { /* canal cerrado */ } };

  const actualizar = useCallback(async () => {
    try {
      aplicar(await api.sesionActual<DatosSesion>());
    } catch {
      aplicar(null);
    } finally {
      setCargando(false);
    }
  }, [aplicar]);

  /** Pregunta al servidor quién es el usuario de la cookie y, si cambió algo, pone la pestaña al día. */
  const ponerseAlDia = useCallback(async () => {
    // Se toma antes de preguntar: si ya no hay sesión, el 401 de la respuesta borra actual.current (EVENTO_SESION_EXPIRADA)
    const antes = actual.current;
    let nueva: DatosSesion | null;
    try { nueva = await api.sesionActual<DatosSesion>(); } catch { nueva = null; }
    if (huella(nueva) === huella(antes)) return;
    if (antes && !nueva) setAviso('Se cerró la sesión en otra pestaña de este navegador.');
    else if (antes && nueva && antes.usuario !== nueva.usuario) setAviso('');
    aplicar(nueva);
  }, [aplicar]);
  const ponerseAlDiaRef = useRef(ponerseAlDia);
  ponerseAlDiaRef.current = ponerseAlDia;

  useEffect(() => { void actualizar(); }, [actualizar]);

  // Avisos entre pestañas y al volver a una pestaña
  useEffect(() => {
    const revisar = () => { void ponerseAlDiaRef.current(); };
    if (typeof BroadcastChannel !== 'undefined') {
      const c = new BroadcastChannel(CANAL);
      c.onmessage = revisar;
      canal.current = c;
    }
    const alVolver = () => { if (document.visibilityState === 'visible' && actual.current) revisar(); };
    document.addEventListener('visibilitychange', alVolver);
    window.addEventListener(EVENTO_SESION_CAMBIADA, revisar);
    return () => {
      canal.current?.close();
      canal.current = null;
      document.removeEventListener('visibilitychange', alVolver);
      window.removeEventListener(EVENTO_SESION_CAMBIADA, revisar);
    };
  }, []);

  // Si cualquier llamada descubre que la sesión expiró, se vuelve a la pantalla de ingreso
  useEffect(() => {
    const alExpirar = (e: Event) => {
      const err = (e as CustomEvent<ErrorApi>).detail;
      if (actual.current) setAviso(err.codigo === 'SESION_EXPIRADA' ? 'Su sesión se cerró por seguridad. Vuelva a ingresar.' : '');
      aplicar(null);
    };
    window.addEventListener(EVENTO_SESION_EXPIRADA, alExpirar);
    return () => window.removeEventListener(EVENTO_SESION_EXPIRADA, alExpirar);
  }, [aplicar]);

  const valor = useMemo<ValorSesion>(() => ({
    cargando,
    sesion,
    aviso,
    async ingresar(usuario, clave) {
      const r = await completa(await api.post<DatosSesion>('/sesion', { usuario, clave }));
      setAviso('');
      aplicar(r);
      avisarPestanas();
      return r;
    },
    async verificar(codigo) {
      const r = await completa(await api.post<DatosSesion>('/sesion/verificacion', { codigo }));
      aplicar(r);
      avisarPestanas();
      return r;
    },
    async salir() {
      try { await api.delete('/sesion'); } catch { /* la sesión ya no existía o cambió en otra pestaña */ }
      aplicar(null);
      setAviso('');
      avisarPestanas();
    },
    actualizar,
    puede: (...roles) => !!sesion && !sesion.verificacionPendiente && roles.includes(sesion.rol)
  }), [cargando, sesion, aviso, actualizar, aplicar]);

  return <Contexto.Provider value={valor}>{children}</Contexto.Provider>;
}

export function useSesion(): ValorSesion {
  const v = useContext(Contexto);
  if (!v) throw new Error('useSesion debe usarse dentro de ProveedorSesion');
  return v;
}
