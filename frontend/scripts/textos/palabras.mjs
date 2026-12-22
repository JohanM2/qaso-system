// Palabras que la guía de textos pide evitar en lo que ve el usuario, con lo que se usa en su lugar.
// Se comparan sin tildes y sin distinguir mayúsculas, como palabras completas («inválido» no choca con «válido»).
//
// La prueba de textos falla si alguna aparece. Las pantallas del operador de la plataforma (persona técnica) pueden
// usar algunas: ver EXCEPCIONES.

export const PALABRAS_A_EVITAR = [
  { patron: 'invalid[oa]s?', ejemplo: 'inválido', usar: 'decir qué está mal y cómo debe ser («La fecha no existe. Elija otra en el calendario.»)' },
  { patron: 'formato', ejemplo: 'formato', usar: 'mostrar un ejemplo de cómo escribirlo' },
  { patron: 'aaaa-mm-dd', ejemplo: 'AAAA-MM-DD', usar: 'el calendario del campo; el usuario no escribe fechas a mano' },
  { patron: 'recursos?', ejemplo: 'recurso', usar: 'el nombre de lo que se buscaba («El producto no existe.»)' },
  { patron: 'solicitud(es)?', ejemplo: 'solicitud', usar: 'lo que pasó («Hubo demasiados intentos seguidos.»)' },
  { patron: 'parametros?', ejemplo: 'parámetro', usar: 'el nombre del dato' },
  { patron: 'operacion(es)?', ejemplo: 'operación', usar: 'lo que la persona intentaba hacer («No se pudo guardar.»)' },
  { patron: 'servidor(es)?', ejemplo: 'servidor', usar: '«la aplicación» o «QASO SYSTEM»' },
  { patron: 'base de datos', ejemplo: 'base de datos', usar: '«la aplicación» o «los datos»' },
  { patron: 'migracion(es)?', ejemplo: 'migración', usar: '«la aplicación no está actualizada»' },
  { patron: 'expir(o|ada|ado|ar|a)', ejemplo: 'expiró', usar: '«se cerró» o «venció»' },
  { patron: 'autenticador(a|as|es)?', ejemplo: 'autenticadora', usar: '«la aplicación de códigos del celular»' },
  { patron: 'autenticad[oa]', ejemplo: 'autenticado', usar: '«con la sesión iniciada»' },
  { patron: 'totp', ejemplo: 'TOTP', usar: '«código de 6 números»' },
  { patron: 'consecutivos?', ejemplo: 'consecutivo', usar: '«número»' },
  { patron: 'en transito', ejemplo: 'en tránsito', usar: '«en camino»' },
  { patron: 'integridad', ejemplo: 'integridad', usar: '«revisar que los datos cuadren»' },
  { patron: 'inactivar|inactivad[oa]s?', ejemplo: 'inactivar', usar: '«desactivar» (el estado sigue siendo «inactivo»)' },
  { patron: 'denegad[oa]', ejemplo: 'acceso denegado', usar: '«no tiene permiso para…»' },
  { patron: 'procesar|procesad[oa]s?', ejemplo: 'procesar', usar: 'el verbo de lo que se hace (guardar, aplicar, recibir)' },
  { patron: 'null|undefined|nan', ejemplo: 'null', usar: 'nunca debe verse' },
  { patron: 'id', ejemplo: 'id', usar: 'el número o el código que ve el usuario' },
  { patron: 'json|api|endpoint|token|hash|sql', ejemplo: 'JSON', usar: 'nunca debe verse (salvo en pantallas técnicas)' },
  { patron: 'exportar|exportad[oa]s?|exportacion', ejemplo: 'exportar', usar: '«descargar»' },
  { patron: 'csv', ejemplo: 'CSV', usar: '«para Excel» (el archivo sigue siendo .csv)' }
];

/**
 * Archivos que pueden usar ciertas palabras: las pantallas del operador de la plataforma (persona técnica) y
 * los textos que nombran el archivo que se descarga.
 */
export const EXCEPCIONES = [
  { archivo: /frontend\/src\/paginas\/Respaldos\.tsx$/, patrones: ['hash', 'json', 'base de datos', 'servidor', 'servidores'] }
];

const sinTildes = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Palabras a evitar que aparecen en un texto. */
export function palabrasEncontradas(texto, archivo = '') {
  const t = sinTildes(texto);
  const encontradas = [];
  for (const p of PALABRAS_A_EVITAR) {
    const exc = EXCEPCIONES.find((e) => e.archivo.test(archivo));
    const re = new RegExp(`(?<![a-zñ])(${p.patron})(?![a-zñ])`, 'g');
    for (const m of t.matchAll(re)) {
      if (exc && exc.patrones.some((x) => new RegExp(`^(${x})$`).test(m[1]))) continue;
      encontradas.push({ palabra: m[1], regla: p });
    }
  }
  return encontradas;
}
