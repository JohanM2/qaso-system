// Saca del código los textos que ve el usuario, para medir su legibilidad y revisar las palabras que se
// deben evitar. Lee el código con el analizador de Vite (Rolldown/oxc), que entiende TypeScript y JSX, así que no
// depende de expresiones regulares sobre el código.
//
// Categorías:
//   backend:  «error» (mensajes de error de la API), «exito» (mensajes de éxito de la API) e «integridad»
//             (resultado de «Revisar los datos»);
//   frontend: «descripcion» (texto bajo el título de cada pantalla), «ayuda» (ayuda junto a un campo),
//             «mensaje» (validaciones y avisos de la interfaz), «glosario», «como-funciona», «primeros-pasos»
//             y «visible» (todo lo demás que se ve: botones, títulos, columnas, estados…).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';

export const RAIZ_PROYECTO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Marca que reemplaza los valores que se calculan al mostrar el texto (códigos, números, nombres). */
export const MARCA = '‹›';

const LETRA = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/;

/** Atributos JSX que se ven en pantalla (o que lee un lector de pantalla). */
const ATRIBUTOS_VISIBLES = new Set([
  'titulo', 'subtitulo', 'etiqueta', 'placeholder', 'title', 'aria-label', 'alt', 'texto', 'label', 'mensaje',
  'resumen', 'textoBoton', 'confirmar', 'pregunta', 'vacio', 'textoVacio', 'accion', 'nombre'
]);
/** Propiedades de objetos cuyo valor se ve en pantalla. */
const PROPIEDADES_VISIBLES = new Set(['texto', 'titulo', 'etiqueta', 'mensaje', 'resumen', 'subtitulo', 'textoBoton', 'vacio', 'pregunta']);
/** Funciones de la interfaz que muestran un mensaje. */
const FUNCIONES_MENSAJE = /^(set(Error|Aviso|Mensaje)\w*|avisar|mostrarError)$/;

function archivos(dir, filtro) {
  const lista = [];
  if (!fs.existsSync(dir)) return lista;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'pruebas') lista.push(...archivos(ruta, filtro)); }
    else if (filtro(e.name)) lista.push(ruta);
  }
  return lista.sort();
}

/** Textos posibles de una expresión: literales, plantillas, condicionales y concatenaciones. */
export function textosDe(n) {
  if (!n) return [];
  switch (n.type) {
    case 'Literal': return typeof n.value === 'string' ? [n.value] : [];
    case 'TemplateLiteral': return [n.quasis.map((q) => q.value.cooked ?? q.value.raw).join(MARCA)];
    case 'ConditionalExpression': return [...textosDe(n.consequent), ...textosDe(n.alternate)];
    case 'LogicalExpression': return textosDe(n.right);
    case 'BinaryExpression': {
      if (n.operator !== '+') return [];
      const a = textosDe(n.left), b = textosDe(n.right);
      if (!a.length && !b.length) return [];
      return [(a[0] ?? MARCA) + (b[0] ?? MARCA)];
    }
    case 'ParenthesizedExpression': case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression':
    case 'JSXExpressionContainer':
      return textosDe(n.expression);
    case 'ArrayExpression': return n.elements.flatMap((e) => textosDe(e));
    default: return [];
  }
}

const nombreDe = (n) => n?.type === 'Identifier' ? n.name : n?.type === 'JSXIdentifier' ? n.name
  : n?.type === 'Literal' ? String(n.value) : n?.type === 'MemberExpression' ? nombreDe(n.property) : null;

function recorrer(nodo, visitar, padre) {
  if (!nodo || typeof nodo !== 'object') return;
  if (Array.isArray(nodo)) { for (const n of nodo) recorrer(n, visitar, padre); return; }
  const esNodo = typeof nodo.type === 'string';
  if (esNodo) visitar(nodo, padre);
  for (const k of Object.keys(nodo)) {
    const v = nodo[k];
    if (v && typeof v === 'object') recorrer(v, visitar, esNodo ? nodo : padre);
  }
}

function lineas(codigo) {
  const inicios = [0];
  for (let i = 0; i < codigo.length; i++) if (codigo[i] === '\n') inicios.push(i + 1);
  return (pos) => {
    let lo = 0, hi = inicios.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (inicios[m] <= pos) lo = m; else hi = m - 1; }
    return lo + 1;
  };
}

/** Espacios normales y sin las marcas de término del glosario: «[[stock mínimo|stock-minimo]]» → «stock mínimo». */
function limpiar(t) {
  return t.replace(/\[\[([^|\]]+)\|[a-z0-9-]+\]\]/g, '$1').replace(/\s+/g, ' ').trim();
}

/** Reglas del backend: mensajes de error y resultados de la revisión de los datos. */
function visitarBackend(archivo, agregar) {
  const enErrores = path.basename(archivo) === 'errores.ts';
  const enSistema = path.basename(archivo) === 'sistema.ts';
  return (n) => {
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression') {
      const objeto = nombreDe(n.callee.object), metodo = nombreDe(n.callee.property);
      if (enSistema && metodo === 'push' && (objeto === 'errores' || objeto === 'avisos')) {
        agregar('integridad', n.arguments[0], n);
      } else if (objeto === 'errores' && metodo !== 'push') {
        agregar('error', n.arguments[0], n);
      }
    } else if (n.type === 'CallExpression' && nombreDe(n.callee) === 'siDuplicado') {
      agregar('error', n.arguments[1], n);
    } else if (n.type === 'NewExpression' && nombreDe(n.callee) === 'ErrorApp') {
      agregar('error', n.arguments[2], n);
    } else if (n.type === 'VariableDeclarator' && /^(MENSAJE_|DUPLICADO_|mensaje[A-Z])/.test(nombreDe(n.id) ?? '')) {
      agregar('error', n.init, n);
    } else if (n.type === 'Property' && nombreDe(n.key) === 'mensaje') {
      // Mensajes de éxito que la API devuelve y la interfaz muestra tal cual
      agregar('exito', n.value, n);
    } else if (enErrores && n.type === 'AssignmentPattern') {
      agregar('error', n.right, n);
    }
  };
}

/** Reglas del frontend: lo que se ve en pantalla. */
function visitarFrontend(archivo, agregar) {
  const enGlosario = /[\\/]ayuda[\\/]glosario\.ts$/.test(archivo);
  const enGuias = /[\\/]ayuda[\\/]guias\.ts$/.test(archivo);
  const enPrimerosPasos = /[\\/]ayuda[\\/]primeros_pasos\.ts$/.test(archivo);
  // Lo que se hace en cada pantalla, que el buscador muestra debajo de su título
  const enPantallas = /[\\/]busqueda[\\/]pantallas\.ts$/.test(archivo);
  return (n, padre) => {
    switch (n.type) {
      case 'JSXText':
        agregar('visible', { type: 'Literal', value: n.value }, n);
        break;
      case 'JSXExpressionContainer':
        if (padre && (padre.type === 'JSXElement' || padre.type === 'JSXFragment')) agregar('visible', n.expression, n);
        break;
      case 'JSXAttribute': {
        const nombre = nombreDe(n.name);
        if (nombre === 'descripcion') agregar('descripcion', n.value, n);
        else if (nombre === 'ayuda') agregar('ayuda', n.value, n);
        else if (ATRIBUTOS_VISIBLES.has(nombre)) agregar('visible', n.value, n);
        break;
      }
      case 'CallExpression': {
        const nombre = nombreDe(n.callee);
        if (nombre && FUNCIONES_MENSAJE.test(nombre)) agregar('mensaje', n.arguments[0], n);
        // Textos que se pasan a funciones auxiliares que arman botones o columnas, como b('inactivar', 'Inactivar', …):
        // cuenta todo literal que parezca texto para personas (empieza con mayúscula y tiene minúsculas)
        else for (const arg of n.arguments) {
          // (los nombres de archivo, como «Inventario.csv», no son texto para leer)
          if (arg.type === 'Literal' && typeof arg.value === 'string' && /^[«¿+−]?\s?\p{Lu}.*\p{Ll}/u.test(arg.value)
            && !/^\S+\.[a-z0-9]{2,4}$/i.test(arg.value)) agregar('visible', arg, n);
        }
        break;
      }
      case 'ReturnStatement':
        // Validaciones que devuelven el mensaje («return 'Agregue al menos un producto.'»); solo frases, no clases ni claves
        if (textosDe(n.argument).some((t) => /\s/.test(t) && /[a-záéíóúñ]{3}/.test(t))) agregar('mensaje', n.argument, n);
        break;
      case 'NewExpression': {
        const nombre = nombreDe(n.callee);
        if (nombre === 'ErrorApi') agregar('mensaje', n.arguments[2], n);
        // Los errores para programadores («useSesion debe usarse dentro de…») no los ve el usuario
        else if (nombre === 'Error' && padre?.type === 'ThrowStatement' && !textosDe(n.arguments[0]).some((t) => /\buse[A-Z]/.test(t))) {
          agregar('mensaje', n.arguments[0], n);
        }
        break;
      }
      case 'Property': {
        const clave = nombreDe(n.key);
        if (!clave || n.value?.type === 'FunctionExpression' || n.value?.type === 'ArrowFunctionExpression') break;
        if (enGlosario) { if (clave === 'definicion' || clave === 'ejemplo') agregar('glosario', n.value, n); else if (clave === 'termino') agregar('visible', n.value, n); }
        else if (enGuias) { if (clave === 'pasos' || clave === 'resumen' || clave === 'consejo') agregar('como-funciona', n.value, n); }
        else if (enPrimerosPasos) { if (clave === 'titulo' || clave === 'detalle') agregar('primeros-pasos', n.value, n); }
        else if (enPantallas && clave === 'accion') agregar('ayuda', n.value, n);
        else if (clave === 'formula') agregar('ayuda', n.value, n); // «Cómo se calcula» de los indicadores del Panel
        else if (PROPIEDADES_VISIBLES.has(clave) || /^[A-Z][A-Z0-9_]+$/.test(clave)) agregar('visible', n.value, n);
        break;
      }
      default:
    }
  };
}

function extraerArchivo(archivo, origen, raiz) {
  const codigo = fs.readFileSync(archivo, 'utf8');
  const lang = archivo.endsWith('.tsx') ? 'tsx' : 'ts';
  const ast = parseAst(codigo, { lang }, archivo);
  const linea = lineas(codigo);
  const rel = path.relative(raiz, archivo).replace(/\\/g, '/');
  const vistos = new Set();
  const lista = [];
  const agregar = (categoria, expr, nodo) => {
    for (const bruto of textosDe(expr)) {
      const texto = limpiar(bruto);
      if (!LETRA.test(texto.replaceAll(MARCA, ''))) continue;
      const ln = linea(nodo.start ?? 0);
      const clave = categoria + '|' + ln + '|' + texto;
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      lista.push({ origen, categoria, texto, archivo: rel, linea: ln });
    }
  };
  const visitar = origen === 'backend' ? visitarBackend(archivo, agregar) : visitarFrontend(archivo, agregar);
  recorrer(ast, visitar, null);
  return lista;
}

/** Todos los textos visibles del backend y del frontend. */
export function extraerTextos(raiz = RAIZ_PROYECTO) {
  const esCodigo = (n) => /\.(ts|tsx)$/.test(n) && !/\.(test|spec)\.tsx?$/.test(n) && !n.endsWith('.d.ts');
  const back = archivos(path.join(raiz, 'backend', 'src'), esCodigo);
  const front = archivos(path.join(raiz, 'frontend', 'src'), esCodigo);
  return [
    ...back.flatMap((a) => extraerArchivo(a, 'backend', raiz)),
    ...front.flatMap((a) => extraerArchivo(a, 'frontend', raiz))
  ];
}

export const CATEGORIAS = {
  error: 'Mensajes de error del servidor',
  exito: 'Mensajes de éxito del servidor',
  integridad: 'Resultados de la revisión de los datos',
  mensaje: 'Mensajes y validaciones de la interfaz',
  descripcion: 'Descripción de cada pantalla',
  ayuda: 'Ayudas junto a los campos',
  glosario: 'Glosario',
  'como-funciona': '«¿Cómo funciona?» de cada pantalla',
  'primeros-pasos': 'Primeros pasos',
  visible: 'Otros textos visibles (botones, títulos, columnas…)'
};

/** Categorías de prosa: a estas se les mide la legibilidad (las demás son etiquetas de una o dos palabras). */
export const CATEGORIAS_PROSA = ['error', 'exito', 'integridad', 'mensaje', 'descripcion', 'ayuda', 'glosario', 'como-funciona', 'primeros-pasos'];
