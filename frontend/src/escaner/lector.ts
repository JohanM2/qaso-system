// Lector de códigos de barras y QR.
//
// Usa la API estándar BarcodeDetector del navegador cuando existe (Chrome en Android) y, si no,
// la misma API implementada con ZXing en WebAssembly (paquete barcode-detector). El archivo .wasm
// se sirve desde la propia aplicación: por defecto la librería lo bajaría de un CDN externo.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export const FORMATOS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code', 'data_matrix'] as const;

export interface Detector {
  detect(fuente: HTMLVideoElement | ImageBitmap | HTMLCanvasElement | ImageData): Promise<{ rawValue: string; format: string }[]>;
}

type ConstructorDetector = new (op: { formats: string[] }) => Detector;

let promesa: Promise<Detector> | null = null;

async function nativo(): Promise<Detector | null> {
  const BD = (globalThis as { BarcodeDetector?: ConstructorDetector & { getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (!BD) return null;
  try {
    const soportados = await BD.getSupportedFormats();
    if (!['ean_13', 'code_128', 'qr_code'].every((f) => soportados.includes(f))) return null;
    return new BD({ formats: FORMATOS.filter((f) => soportados.includes(f)) });
  } catch {
    return null;
  }
}

/** Crea el lector una sola vez (cargar ZXing toma un momento la primera vez). */
export function obtenerDetector(): Promise<Detector> {
  promesa ??= (async () => {
    const propio = await nativo();
    if (propio) return propio;
    const { BarcodeDetector, prepareZXingModule } = await import('barcode-detector/ponyfill');
    prepareZXingModule({
      overrides: { locateFile: (ruta: string, prefijo: string) => (ruta.endsWith('.wasm') ? new URL(wasmUrl, window.location.href).href : prefijo + ruta) },
      fireImmediately: false
    });
    return new BarcodeDetector({ formats: [...FORMATOS] }) as unknown as Detector;
  })().catch((e) => { promesa = null; throw e; });
  return promesa;
}

/** Mensaje claro para cada problema con la cámara. */
export function textoErrorCamara(e: unknown): string {
  if (!window.isSecureContext) {
    return 'Aquí el navegador no deja usar la cámara porque la conexión no es segura. Escriba el código abajo.';
  }
  const nombre = (e as { name?: string })?.name;
  if (nombre === 'NotAllowedError' || nombre === 'SecurityError') return 'No se dio permiso para usar la cámara. Actívelo en la configuración del navegador o escriba el código abajo.';
  if (nombre === 'NotFoundError' || nombre === 'OverconstrainedError') return 'No se encontró una cámara en este equipo. Escriba el código abajo.';
  if (nombre === 'NotReadableError') return 'Otra aplicación está usando la cámara. Ciérrela y vuelva a intentar.';
  return 'No se pudo encender la cámara. Escriba el código abajo.';
}

/** Pitido corto al leer un código (si el navegador lo permite) y vibración en el celular. */
export function avisarLectura(ok = true): void {
  try {
    navigator.vibrate?.(ok ? 60 : [40, 60, 40]);
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const vol = ctx.createGain();
    osc.frequency.value = ok ? 1500 : 300;
    vol.gain.value = 0.08;
    osc.connect(vol).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.2));
    osc.onended = () => void ctx.close();
  } catch {
    /* sin sonido: no es importante */
  }
}
