// Campos de los datos de una empresa. Los usa "Mi empresa" (ADMIN) y la pantalla Empresas (PLATAFORMA).
import { Campo } from '../componentes/Pagina';

export interface DatosFormEmpresa { nombre: string; nit: string; direccion: string; telefono: string; correo: string }
export const EMPRESA_VACIA: DatosFormEmpresa = { nombre: '', nit: '', direccion: '', telefono: '', correo: '' };

export const recortarEmpresa = (d: DatosFormEmpresa): DatosFormEmpresa =>
  ({ nombre: d.nombre.trim(), nit: d.nit.trim(), direccion: d.direccion.trim(), telefono: d.telefono.trim(), correo: d.correo.trim() });

export function CamposEmpresa({ d, cambiar, prefijo, enfocar }: { d: DatosFormEmpresa; cambiar(d: DatosFormEmpresa): void; prefijo: string; enfocar?: boolean }) {
  const campo = (k: keyof DatosFormEmpresa) => ({ value: d[k], onChange: (e: { target: { value: string } }) => cambiar({ ...d, [k]: e.target.value }) });
  return (
    <div className="rejilla">
      <Campo etiqueta="Nombre o razón social" id={`${prefijo}-nombre`} ayuda="Dos empresas no pueden tener el mismo nombre.">
        <input id={`${prefijo}-nombre`} {...campo('nombre')} minLength={2} maxLength={100} required autoFocus={enfocar} autoComplete="organization"
          aria-describedby={`${prefijo}-nombre-ayuda`} />
      </Campo>
      <Campo etiqueta="NIT" id={`${prefijo}-nit`} termino="nit" ayuda="Opcional. Si no escribe el número después del guion, la aplicación lo calcula.">
        <input id={`${prefijo}-nit`} {...campo('nit')} maxLength={20} inputMode="numeric" autoComplete="off" placeholder="900123456-8" aria-describedby={`${prefijo}-nit-ayuda`} />
      </Campo>
      <Campo etiqueta="Teléfono" id={`${prefijo}-telefono`}>
        <input id={`${prefijo}-telefono`} type="tel" {...campo('telefono')} maxLength={30} autoComplete="tel" placeholder="Opcional" />
      </Campo>
      <Campo etiqueta="Correo" id={`${prefijo}-correo`}>
        <input id={`${prefijo}-correo`} type="email" {...campo('correo')} maxLength={254} autoComplete="email" placeholder="Opcional" />
      </Campo>
      <Campo etiqueta="Dirección" id={`${prefijo}-direccion`} ancho>
        <input id={`${prefijo}-direccion`} {...campo('direccion')} maxLength={200} autoComplete="street-address" placeholder="Opcional" />
      </Campo>
    </div>
  );
}
