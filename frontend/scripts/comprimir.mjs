import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets');
const TIPOS = /\.(js|css|wasm|svg|json)$/;
let antes = 0, despues = 0, n = 0;
for (const nombre of fs.readdirSync(ASSETS)) {
  const archivo = path.join(ASSETS, nombre);
  if (!TIPOS.test(nombre)) continue;
  const original = fs.readFileSync(archivo);
  if (original.length < 1024) continue;
  const gz = zlib.gzipSync(original, { level: 9 });
  if (gz.length >= original.length) continue;
  fs.writeFileSync(archivo + '.gz', gz);
  const { atime, mtime } = fs.statSync(archivo);
  fs.utimesSync(archivo + '.gz', atime, mtime);
  antes += original.length; despues += gz.length; n++;
}
console.log(`Comprimidos de antemano: ${n} archivos · ${(antes / 1024).toFixed(0)} KB → ${(despues / 1024).toFixed(0)} KB (gzip nivel 9)`);
