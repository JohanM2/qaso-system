// Ventana del escáner: muestra la cámara (la trasera en el celular), lee códigos de barras
// y QR, suena y vibra al leer, y deja escribir el código si no hay cámara o no se dio permiso.
//
// - Modo normal: se cierra después de la primera lectura correcta.
// - Modo continuo (traslados, recepciones, conteo físico): sigue abierta y muestra cada lectura;
//   el mismo código no se vuelve a tomar hasta pasados 2 segundos, para no contarlo dos veces sin querer.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Ventana } from '../componentes/Ventana';
import { Mensaje, textoError } from '../componentes/Mensaje';
import { avisarLectura, obtenerDetector, textoErrorCamara, type Detector } from './lector';

export interface PropsEscaner {
  titulo?: string;
  /** Recibe lo leído. Devuelve el texto a mostrar (o nada); si lanza un error, se muestra y se sigue leyendo. */
  alLeer(valor: string): Promise<string | void> | string | void;
  alCerrar(): void;
  continuo?: boolean;
  /** Texto de ayuda bajo la cámara. */
  ayuda?: string;
}

type EstadoCamara = 'iniciando' | 'activa' | 'sin-camara';
const PAUSA_MS = 120;
const REPETIDO_MS = 2000;

export function Escaner({ titulo = 'Escanear código', alLeer, alCerrar, continuo = false, ayuda }: PropsEscaner) {
  const video = useRef<HTMLVideoElement>(null);
  const pista = useRef<MediaStreamTrack | null>(null);
  const ocupado = useRef(false);
  const ultimo = useRef<{ valor: string; en: number }>({ valor: '', en: 0 });
  const leer = useRef(alLeer);
  leer.current = alLeer;
  const cerrar = useRef(alCerrar);
  cerrar.current = alCerrar;

  const [camara, setCamara] = useState<EstadoCamara>('iniciando');
  const [problema, setProblema] = useState('');
  const [aviso, setAviso] = useState<{ tipo: 'exito' | 'error'; texto: string } | null>(null);
  const [lecturas, setLecturas] = useState(0);
  const [linterna, setLinterna] = useState<boolean | null>(null);
  const [manual, setManual] = useState('');
  const idManual = useId();

  async function procesar(valor: string) {
    const v = valor.trim();
    if (!v || ocupado.current) return;
    ocupado.current = true;
    try {
      const texto = await leer.current(v);
      avisarLectura(true);
      setLecturas((n) => n + 1);
      setAviso({ tipo: 'exito', texto: texto || `Leído: ${v}` });
      if (!continuo) cerrar.current();
    } catch (e) {
      avisarLectura(false);
      setAviso({ tipo: 'error', texto: textoError(e) });
    } finally {
      ocupado.current = false;
    }
  }

  useEffect(() => {
    let activo = true;
    let espera: ReturnType<typeof setTimeout> | undefined;
    let flujo: MediaStream | null = null;
    let detector: Detector | null = null;

    async function ciclo() {
      if (!activo) return;
      const v = video.current;
      if (detector && v && v.readyState >= 2 && !ocupado.current) {
        try {
          const halladas = await detector.detect(v);
          const valor = halladas.find((h) => h.rawValue)?.rawValue;
          const ahora = Date.now();
          if (valor && activo && !(valor === ultimo.current.valor && ahora - ultimo.current.en < REPETIDO_MS)) {
            ultimo.current = { valor, en: ahora };
            await procesar(valor);
          } else if (valor) {
            ultimo.current.en = ahora; // sigue frente a la cámara: se alarga la espera
          }
        } catch {
          /* un cuadro que no se pudo leer: se intenta con el siguiente */
        }
      }
      if (activo) espera = setTimeout(() => void ciclo(), PAUSA_MS);
    }

    (async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setProblema(textoErrorCamara(null));
        setCamara('sin-camara');
        return;
      }
      try {
        flujo = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
        });
        if (!activo) { flujo.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!;
        v.srcObject = flujo;
        await v.play().catch(() => { /* algunos navegadores ya lo reproducen solos */ });
        pista.current = flujo.getVideoTracks()[0] ?? null;
        const capacidades = (pista.current?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setLinterna(capacidades.torch ? false : null);
        setCamara('activa');
        detector = await obtenerDetector();
        void ciclo();
      } catch (e) {
        if (!activo) return;
        setProblema(textoErrorCamara(e));
        setCamara('sin-camara');
      }
    })();

    return () => {
      activo = false;
      clearTimeout(espera);
      flujo?.getTracks().forEach((t) => t.stop());
      pista.current = null;
    };
    // procesar usa referencias: el efecto corre una sola vez
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function cambiarLinterna() {
    if (!pista.current || linterna === null) return;
    try {
      await pista.current.applyConstraints({ advanced: [{ torch: !linterna } as MediaTrackConstraintSet] });
      setLinterna(!linterna);
    } catch {
      setLinterna(null);
    }
  }

  function enviarManual(e: FormEvent) {
    e.preventDefault();
    const v = manual;
    setManual('');
    void procesar(v);
  }

  return (
    <Ventana titulo={titulo} alCerrar={alCerrar}>
      <div className="escaner">
        {camara !== 'sin-camara' ? (
          <div className="escaner-vista">
            <video ref={video} className="escaner-video" muted playsInline aria-label="Vista de la cámara" data-estado={camara} />
            <span className="escaner-mira" aria-hidden="true" />
            {camara === 'iniciando' && <p className="escaner-estado">Encendiendo la cámara…</p>}
          </div>
        ) : (
          <Mensaje tipo="aviso">{problema}</Mensaje>
        )}
        {ayuda && camara !== 'sin-camara' && <p className="texto-ayuda">{ayuda}</p>}

        <div className="escaner-estado-lectura" role="status" aria-live="polite">
          {aviso && <p className={'mensaje ' + (aviso.tipo === 'exito' ? 'mensaje-exito' : 'mensaje-error')}>{aviso.texto}</p>}
          {continuo && lecturas > 0 && <p className="texto-ayuda">{lecturas === 1 ? '1 código leído' : `${lecturas} códigos leídos`} desde que abrió el escáner.</p>}
        </div>

        <form className="escaner-manual" onSubmit={enviarManual}>
          <label htmlFor={idManual}>Escribir el código</label>
          <div className="escaner-manual-fila">
            <input id={idManual} value={manual} onChange={(e) => setManual(e.target.value)} autoComplete="off" spellCheck={false}
              inputMode="text" placeholder="Código de barras o del producto" autoFocus={camara === 'sin-camara'} />
            <button type="submit" className="boton boton-secundario boton-chico" disabled={!manual.trim()}>Usar código</button>
          </div>
        </form>

        <div className="acciones">
          {linterna !== null && (
            <button type="button" className="boton boton-secundario boton-chico" aria-pressed={linterna} onClick={() => void cambiarLinterna()}>
              {linterna ? 'Apagar linterna' : 'Encender linterna'}
            </button>
          )}
          <button type="button" className="boton boton-principal boton-chico" onClick={alCerrar}>{continuo ? 'Terminar' : 'Cancelar'}</button>
        </div>
      </div>
    </Ventana>
  );
}
