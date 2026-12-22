// Escritor mínimo de archivos .zip (sin paquetes externos), para armar la plantilla .xlsx de la importación.
// Cada parte se comprime con Deflate; los nombres van en UTF-8 (bit 11) y la fecha es fija (1 de enero de 1980),
// así el mismo contenido siempre da el mismo archivo.
import zlib from 'node:zlib';

export interface EntradaZip {
  nombre: string;
  datos: Buffer | string;
  /** false: la parte se guarda sin comprimir (método 0), como hacen algunos programas con partes pequeñas. */
  comprimir?: boolean;
}

const FECHA_DOS = 0x0021; // 1980-01-01
const HORA_DOS = 0;

export function crearZip(entradas: EntradaZip[]): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let desplazamiento = 0;
  for (const e of entradas) {
    const datos = typeof e.datos === 'string' ? Buffer.from(e.datos, 'utf8') : e.datos;
    const metodo = e.comprimir === false ? 0 : 8;
    const comprimido = metodo === 8 ? zlib.deflateRawSync(datos, { level: 9 }) : datos;
    const nombre = Buffer.from(e.nombre, 'utf8');
    const crc = zlib.crc32(datos) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);          // versión necesaria
    local.writeUInt16LE(0x0800, 6);      // nombres en UTF-8
    local.writeUInt16LE(metodo, 8);      // 8 = Deflate, 0 = sin comprimir
    local.writeUInt16LE(HORA_DOS, 10);
    local.writeUInt16LE(FECHA_DOS, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    local.writeUInt16LE(0, 28);
    locales.push(local, nombre, comprimido);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);        // versión que lo creó
    central.writeUInt16LE(20, 6);        // versión necesaria
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(metodo, 10);
    central.writeUInt16LE(HORA_DOS, 12);
    central.writeUInt16LE(FECHA_DOS, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(datos.length, 24);
    central.writeUInt16LE(nombre.length, 28);
    // 30 extra, 32 comentario, 34 disco, 36 atributos internos, 38 externos: 0
    central.writeUInt32LE(desplazamiento, 42);
    centrales.push(central, nombre);

    desplazamiento += local.length + nombre.length + comprimido.length;
  }
  const directorio = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(entradas.length, 8);
  fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(directorio.length, 12);
  fin.writeUInt32LE(desplazamiento, 16);
  return Buffer.concat([...locales, directorio, fin]);
}
