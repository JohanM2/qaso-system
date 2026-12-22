// @vitest-environment node
// lo que se imprime se puede leer. Cada tipo de código que usan las etiquetas se genera con
// bwip-js (la misma librería de la pantalla Etiquetas) y se vuelve a leer con ZXing (la misma del escáner).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import bwipjs from 'bwip-js/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { direccionQr, simbologia } from '../escaner/codigos';

beforeAll(async () => {
  // El archivo .wasm se carga del disco (nunca de internet)
  const ruta = createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm');
  const wasm = fs.readFileSync(ruta);
  await prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) }, fireImmediately: true });
});

async function leer(bcid: string, texto: string): Promise<{ texto: string; formato: string }[]> {
  const png = await bwipjs.toBuffer({ bcid, text: texto, scale: 3, height: 12, includetext: true, paddingwidth: 10, paddingheight: 10, backgroundcolor: 'FFFFFF' });
  const r = await readBarcodes(new Uint8Array(png), { tryHarder: true, formats: [] });
  return r.map((x) => ({ texto: x.text, formato: x.format }));
}

describe('Ida y vuelta: generar el código de la etiqueta y leerlo', () => {
  const casos: [string, string][] = [
    ['7702004003508', 'EAN-13'], ['2009000000018', 'EAN-13'], ['96385074', 'EAN-8'], ['036000291452', 'UPC-A'],
    ['P001', 'Code128'], ['CAJA 12/X-9', 'Code128']
  ];
  for (const [valor, formato] of casos) {
    it(`${valor} (${formato})`, async () => {
      const leidos = await leer(simbologia(valor), valor);
      expect(leidos).toHaveLength(1);
      if (formato === 'UPC-A') {
        // ZXing entrega el UPC-A como EAN-13 con un 0 adelante; el servidor busca también esa forma
        // (GET /productos/escaneo prueba el valor con y sin ese 0)
        expect(leidos[0].texto).toBe('0' + valor);
        return;
      }
      expect(leidos[0].texto).toBe(valor);
      expect(leidos[0].formato.replace(/[^A-Za-z0-9]/g, '')).toBe(formato.replace(/[^A-Za-z0-9]/g, ''));
    });
  }
  it('el QR lleva la dirección de la ficha del producto', async () => {
    const url = direccionQr('P 001/á', 'https://qaso.ejemplo.co');
    const leidos = await leer('qrcode', url);
    expect(leidos.map((l) => l.texto)).toEqual(['https://qaso.ejemplo.co/productos/P%20001%2F%C3%A1']);
  });
});
