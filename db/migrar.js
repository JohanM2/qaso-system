// QASO SYSTEM · Ejecutor de migraciones.
//
// Aplica, en orden, los archivos db/migraciones/NNN_nombre.sql que todavía no se han aplicado
// y los anota en la tabla schema_migraciones con su huella SHA-256. Si alguien modifica una
// migración que ya se aplicó, se detiene: los cambios siempre van en un archivo nuevo.
// Entiende la instrucción DELIMITER, así que los mismos archivos funcionan en MySQL Workbench.
//
// Uso (desde la carpeta db/):
//   npm run migrar                      aplica las migraciones pendientes en qaso_dev
//   node migrar.js --bd=qaso_pruebas    lo mismo en otra base permitida
//   node migrar.js --semillas           además carga los datos de prueba (solo si no hay productos)
//   node migrar.js --reiniciar          BORRA la base y la crea de nuevo (en producción, nunca la principal)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');
const { leerEntorno } = require('./entorno');

const DIR_MIGRACIONES = path.join(__dirname, 'migraciones');
const ARCHIVO_SEMILLAS = path.join(__dirname, 'semillas', 'datos_prueba.sql');
const PATRON_ARCHIVO = /^(\d{3})_[a-z0-9_]+\.sql$/;

/**
 * Divide un guion SQL en sentencias. Respeta comillas, comentarios y la instrucción
 * DELIMITER (usada para los disparadores), igual que MySQL Workbench.
 */
function dividirSql(texto) {
  const s = texto.replace(/\r\n?/g, '\n');
  const n = s.length;
  const sentencias = [];
  let delimitador = ';';
  let actual = '';
  let tieneCodigo = false;   // la sentencia actual tiene algo más que espacios y comentarios
  let i = 0;

  const finDeLinea = (desde) => { const f = s.indexOf('\n', desde); return f === -1 ? n : f; };

  while (i < n) {
    // DELIMITER solo se reconoce al inicio de una línea y entre sentencias
    if ((i === 0 || s[i - 1] === '\n') && !tieneCodigo) {
      const fin = finDeLinea(i);
      const m = s.slice(i, fin).match(/^\s*DELIMITER\s+(\S+)\s*$/i);
      if (m) {
        delimitador = m[1];
        actual = '';
        i = fin + 1;
        continue;
      }
    }

    const c = s[i];

    // Comentarios: "-- ", "#" y /* ... */
    if ((c === '-' && s[i + 1] === '-' && (i + 2 >= n || /\s/.test(s[i + 2]))) || c === '#') {
      const fin = finDeLinea(i);
      actual += s.slice(i, fin);
      i = fin;
      continue;
    }
    if (c === '/' && s[i + 1] === '*') {
      const fin = s.indexOf('*/', i + 2);
      if (fin === -1) throw new Error('Comentario /* sin cerrar');
      actual += s.slice(i, fin + 2);
      i = fin + 2;
      continue;
    }

    // Texto entre comillas simples, dobles o acentos graves
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < n) {
        if (s[j] === '\\' && c !== '`') { j += 2; continue; }
        if (s[j] === c) {
          if (s[j + 1] === c) { j += 2; continue; }   // comilla duplicada = comilla literal
          break;
        }
        j++;
      }
      if (j >= n) throw new Error('Texto entre comillas sin cerrar');
      actual += s.slice(i, j + 1);
      tieneCodigo = true;
      i = j + 1;
      continue;
    }

    // Fin de sentencia
    if (s.startsWith(delimitador, i)) {
      if (tieneCodigo) sentencias.push(actual.trim());
      actual = '';
      tieneCodigo = false;
      i += delimitador.length;
      continue;
    }

    actual += c;
    if (!/\s/.test(c)) tieneCodigo = true;
    i++;
  }
  if (tieneCodigo) sentencias.push(actual.trim());
  return sentencias;
}

function huella(texto) {
  return crypto.createHash('sha256').update(texto.replace(/\r\n?/g, '\n'), 'utf8').digest('hex');
}

/** Lista las migraciones del directorio y verifica que estén numeradas 001, 002, 003... sin huecos. */
function listarMigraciones(directorio) {
  const archivos = fs.readdirSync(directorio).filter((a) => a.endsWith('.sql')).sort();
  return archivos.map((archivo, idx) => {
    const m = archivo.match(PATRON_ARCHIVO);
    if (!m) throw new Error('Nombre de migración inválido: ' + archivo + ' (use NNN_nombre_en_minusculas.sql)');
    const version = parseInt(m[1], 10);
    if (version !== idx + 1) throw new Error('Las migraciones deben ir numeradas sin huecos: se esperaba ' +
      String(idx + 1).padStart(3, '0') + ' y se encontró ' + archivo);
    const contenido = fs.readFileSync(path.join(directorio, archivo), 'utf8');
    return { version, archivo, contenido, huella: huella(contenido) };
  });
}

/** Aplica las migraciones pendientes en la base de la conexión. Devuelve los archivos aplicados. */
async function aplicarMigraciones(conexion, { directorio = DIR_MIGRACIONES, registrar = () => {} } = {}) {
  await conexion.query(
    'CREATE TABLE IF NOT EXISTS schema_migraciones (' +
    '  version     SMALLINT UNSIGNED PRIMARY KEY,' +
    '  archivo     VARCHAR(100) NOT NULL,' +
    '  huella      CHAR(64)     NOT NULL,' +
    '  aplicada_en DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP)');

  const migraciones = listarMigraciones(directorio);
  const [filas] = await conexion.query('SELECT version, archivo, huella FROM schema_migraciones ORDER BY version');
  const aplicadas = new Map(filas.map((f) => [Number(f.version), f]));

  for (const [version, f] of aplicadas) {
    const m = migraciones.find((x) => x.version === version);
    if (!m) throw new Error('La base tiene aplicada la migración ' + f.archivo + ', pero el archivo ya no existe.');
    if (m.huella !== f.huella) {
      throw new Error('La migración ' + m.archivo + ' ya se aplicó y su contenido cambió. ' +
        'No modifique migraciones aplicadas: cree una nueva con el siguiente número.');
    }
  }

  const nuevas = [];
  for (const m of migraciones) {
    if (aplicadas.has(m.version)) continue;
    const sentencias = dividirSql(m.contenido);
    for (let k = 0; k < sentencias.length; k++) {
      try {
        await conexion.query(sentencias[k]);
      } catch (err) {
        const inicio = sentencias[k].replace(/\s+/g, ' ').slice(0, 90);
        throw new Error('Falló ' + m.archivo + ', sentencia ' + (k + 1) + ' de ' + sentencias.length +
          ' ("' + inicio + '..."): ' + err.message);
      }
    }
    await conexion.query('INSERT INTO schema_migraciones (version, archivo, huella) VALUES (?, ?, ?)',
      [m.version, m.archivo, m.huella]);
    registrar('Aplicada ' + m.archivo + ' (' + sentencias.length + ' sentencias)');
    nuevas.push(m.archivo);
  }
  return nuevas;
}

/** Carga los datos de prueba en una sola transacción. Se niega si ya hay productos. */
async function cargarSemillas(conexion, { archivo = ARCHIVO_SEMILLAS } = {}) {
  const [[{ n }]] = await conexion.query('SELECT COUNT(*) AS n FROM productos');
  if (Number(n) > 0) throw new Error('La base ya tiene productos; los datos de prueba solo se cargan en una base vacía (use --reiniciar).');
  const sentencias = dividirSql(fs.readFileSync(archivo, 'utf8'));
  await conexion.beginTransaction();
  try {
    for (const s of sentencias) await conexion.query(s);
    await conexion.commit();
  } catch (err) {
    await conexion.rollback();
    throw new Error('No se cargaron los datos de prueba: ' + err.message);
  }
  return sentencias.length;
}

/** Abre una conexión con el usuario migrador. Sin "bd" se conecta al servidor sin elegir base. */
function conectar(entorno, bd) {
  return mysql.createConnection({
    ...(entorno.socket ? { socketPath: entorno.socket } : { host: entorno.host, port: entorno.puerto }),
    user: entorno.migrador.usuario,
    password: entorno.migrador.clave,
    database: bd,
    charset: 'utf8mb4',
    dateStrings: true,
    multipleStatements: false
  });
}

/** Variable que confirma, solo para un comando, que se quiere borrar la base principal en producción. */
const CONFIRMAR_BORRADO = 'QASO_BORRAR_BASE_PRODUCCION';

function revisarBorrado(entorno, bd, variables = process.env) {
  if (!entorno.produccion || bd !== entorno.bd || variables[CONFIRMAR_BORRADO] === bd) return;
  throw new Error('En producción no se borra la base ' + bd + '. Para una recuperación de desastre, defina ' +
    CONFIRMAR_BORRADO + '=' + bd + ' solo para ese comando.');
}

/** Crea la base si no existe; con reiniciar=true la borra antes. Solo acepta las bases de .env. */
async function prepararBase(entorno, bd, { reiniciar = false } = {}) {
  const permitidas = [entorno.bd, entorno.bdPruebas, entorno.bdRestauracion].filter(Boolean);
  if (!permitidas.includes(bd) || !/^[a-z][a-z0-9_]{2,30}$/.test(bd)) {
    throw new Error('Base no permitida: ' + bd + '. Solo se aceptan: ' + permitidas.join(', ') + '.');
  }
  if (reiniciar) revisarBorrado(entorno, bd);
  const c = await conectar(entorno);
  try {
    if (reiniciar) await c.query('DROP DATABASE IF EXISTS `' + bd + '`');
    await c.query('CREATE DATABASE IF NOT EXISTS `' + bd + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci');
  } finally {
    await c.end();
  }
}

async function main() {
  const entorno = leerEntorno();
  const args = process.argv.slice(2);
  const opcion = (nombre) => args.includes('--' + nombre);
  const valor = (nombre) => { const a = args.find((x) => x.startsWith('--' + nombre + '=')); return a ? a.split('=')[1] : null; };
  const bd = valor('bd') || entorno.bd;

  if (opcion('reiniciar')) console.log('Reiniciando la base ' + bd + ' (se borran sus datos)...');
  await prepararBase(entorno, bd, { reiniciar: opcion('reiniciar') });

  const c = await conectar(entorno, bd);
  try {
    const nuevas = await aplicarMigraciones(c, { registrar: (t) => console.log('  ' + t) });
    console.log(nuevas.length ? 'Migraciones aplicadas en ' + bd + ': ' + nuevas.length : 'La base ' + bd + ' ya estaba al día.');
    if (opcion('semillas')) {
      const total = await cargarSemillas(c);
      console.log('Datos de prueba cargados (' + total + ' sentencias).');
    }
  } finally {
    await c.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('ERROR: ' + err.message);
    process.exitCode = 1;
  });
}

module.exports = { dividirSql, huella, listarMigraciones, aplicarMigraciones, cargarSemillas, conectar, prepararBase, revisarBorrado, DIR_MIGRACIONES, ARCHIVO_SEMILLAS };
