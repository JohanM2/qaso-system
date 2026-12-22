// Etiqueta de un producto: nombre, código, código de barras y QR.
// Los códigos se dibujan en SVG con bwip-js y se muestran como imagen (data:), así el SVG nunca se
// inserta en la página como HTML.
import { toSVG } from 'bwip-js/browser';
import { direccionQr, simbologia, type Simbologia } from '../escaner/codigos';

export type FormatoEtiqueta = 'a4' | 'termica';

export interface DatosEtiqueta { codigo: string; nombre: string; unidad: string; codigoBarras: string }

/** Imagen (data:image/svg+xml) de un código de barras o un QR. */
export function imagenCodigo(texto: string, tipo: Simbologia | 'qrcode', altoMm = 10): string {
  const opciones = tipo === 'qrcode'
    ? { bcid: 'qrcode', text: texto, eclevel: 'M', scale: 3 }
    : { bcid: tipo, text: texto, scale: 3, height: altoMm, includetext: true, textxalign: 'center' as const, textsize: 9 };
  const svg = toSVG(opciones);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/** Imágenes de la etiqueta de un producto (se calculan una vez por producto, no por copia). */
export function imagenesEtiqueta(p: DatosEtiqueta, formato: FormatoEtiqueta, conQr: boolean, origen?: string) {
  const valor = p.codigoBarras || p.codigo;
  const tipo = p.codigoBarras ? simbologia(p.codigoBarras) : 'code128';
  return {
    valor, tipo,
    barras: imagenCodigo(valor, tipo, formato === 'termica' ? 7 : 9),
    qr: conQr ? imagenCodigo(direccionQr(p.codigo, origen), 'qrcode') : null
  };
}

export function Etiqueta({ p, imagenes, empresa, formato }: {
  p: DatosEtiqueta; imagenes: ReturnType<typeof imagenesEtiqueta>; empresa?: string; formato: FormatoEtiqueta;
}) {
  return (
    <div className={'etiqueta etiqueta-' + formato} data-codigo={p.codigo}>
      <div className="etiqueta-texto">
        {empresa && <span className="etiqueta-empresa">{empresa}</span>}
        <strong className="etiqueta-nombre">{p.nombre}</strong>
        <span className="etiqueta-codigo">{p.codigo} · {p.unidad}</span>
      </div>
      <div className="etiqueta-codigos">
        <img className="etiqueta-barras" src={imagenes.barras} alt={`Código de barras ${imagenes.valor}`} />
        {imagenes.qr && <img className="etiqueta-qr" src={imagenes.qr} alt={`Código QR que abre la ficha del producto ${p.codigo}`} />}
      </div>
    </div>
  );
}
