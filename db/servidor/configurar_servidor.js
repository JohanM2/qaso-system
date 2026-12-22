'use strict';
const readline = require('node:readline');
const mysqlBase = require('mysql2');
const mysql = require('mysql2/promise');
const { leerEntorno } = require('../entorno');

const NOMBRE_VALIDO = /^[a-z][a-z0-9_]{2,30}$/;

/** Pide un texto sin mostrarlo en pantalla (para la contraseña de root). */
function pedirOculto(pregunta) {
  return new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let mostrando = true;
    rl._writeToOutput = (s) => { if (mostrando) rl.output.write(s); else if (s.includes('\n')) rl.output.write('\n'); };
    rl.question(pregunta, (respuesta) => { rl.close(); resolver(respuesta); });
    mostrando = false;
  });
}

/** Bases que se crean en este servidor. */
function basesDe(e) {
  return e.produccion ? [e.bd, e.bdRestauracion] : [e.bd, e.bdPruebas, e.bdRestauracion];
}

/** Revisa los nombres y las claves de .env y devuelve las bases de este servidor. */
function validar(e) {
  const bases = basesDe(e);
  if (new Set(bases).size !== bases.length) throw new Error('Las bases de .env deben tener nombres distintos: ' + bases.join(', '));
  for (const n of [...bases, e.migrador.usuario, e.app.usuario]) {
    if (!NOMBRE_VALIDO.test(n)) throw new Error('Nombre no permitido en .env: ' + n);
  }
  if (e.migrador.usuario === e.app.usuario) throw new Error('El migrador y la aplicación deben ser usuarios de MySQL distintos.');
  if (!e.migrador.clave || !e.app.clave) throw new Error('Faltan DB_MIGRADOR_CLAVE o DB_APP_CLAVE en .env.');
  return bases;
}

/**
 * Sentencias que dejan lista la base: las bases, los dos usuarios (solo desde localhost) con las claves de .env,
 * sus permisos y la opción que permite crear disparadores. Los nombres ya pasaron por NOMBRE_VALIDO y los textos
 * van escapados. Con el registro binario activo (opción por defecto de MySQL 8.4), crear disparadores exige SUPER;
 * log_bin_trust_function_creators lo permite al migrador sin darle SUPER, y SET PERSIST la conserva al reiniciar.
 */
function sentencias(e) {
  const bases = validar(e);
  const texto = (s) => mysqlBase.escape(s);
  const cuenta = (u) => texto(u) + "@'localhost'";
  return [
    ...bases.map((bd) => 'CREATE DATABASE IF NOT EXISTS `' + bd + '` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci'),
    ...[e.migrador, e.app].flatMap((u) => [
      'CREATE USER IF NOT EXISTS ' + cuenta(u.usuario) + ' IDENTIFIED BY ' + texto(u.clave),
      'ALTER USER ' + cuenta(u.usuario) + ' IDENTIFIED BY ' + texto(u.clave)
    ]),
    ...bases.flatMap((bd) => [
      'GRANT ALL PRIVILEGES ON `' + bd + '`.* TO ' + cuenta(e.migrador.usuario),
      'GRANT SELECT, INSERT, UPDATE, DELETE ON `' + bd + '`.* TO ' + cuenta(e.app.usuario)
    ]),
    'SET PERSIST log_bin_trust_function_creators = 1'
  ];
}

async function main() {
  const e = leerEntorno();
  if (process.argv.includes('--sql')) {
    process.stdout.write(sentencias(e).map((s) => s + ';').join('\n') + '\n');
    return;
  }
  const bases = validar(e);
  const claveRoot = process.env.MYSQL_ROOT_CLAVE || await pedirOculto('Contraseña de root de MySQL (no se muestra ni se guarda): ');
  if (!claveRoot) throw new Error('Se necesita la contraseña de root de MySQL.');

  const destino = e.socket ? { socketPath: e.socket } : { host: e.host, port: e.puerto };
  const c = await mysql.createConnection({ ...destino, user: 'root', password: claveRoot });
  try {
    const [[v]] = await c.query('SELECT VERSION() AS version');
    console.log('Conectado a MySQL ' + v.version + ' como root.');
    if (process.argv.includes('--revisar')) return await revisar(c, e, bases);
    for (const s of sentencias(e)) await c.query(s);
    console.log('Bases listas: ' + bases.join(', ') + '.');
    console.log('Usuarios listos (solo desde localhost): ' + e.migrador.usuario + ' (todo en sus bases) y ' + e.app.usuario + ' (solo datos).');
    console.log('log_bin_trust_function_creators = 1 (persistente).');
  } finally {
    await c.end();
  }
}

async function revisar(c, e, bases) {
  const [[s]] = await c.query('SELECT @@bind_address AS escucha, @@port AS puerto, @@require_secure_transport AS soloTls, ' +
    '@@log_bin AS registroBinario, @@log_bin_trust_function_creators AS confiarFunciones');
  console.log('\nServidor: escucha en ' + s.escucha + ':' + s.puerto + ' · solo conexiones cifradas: ' + (s.soloTls ? 'sí' : 'no') +
    ' · registro binario: ' + (s.registroBinario ? 'sí' : 'no') + ' · log_bin_trust_function_creators: ' + s.confiarFunciones);
  const [filasBases] = await c.query('SHOW DATABASES');
  const existentes = filasBases.map((f) => Object.values(f)[0]);
  const sistema = ['information_schema', 'mysql', 'performance_schema', 'sys'];
  console.log('\nBases de datos (sin las del sistema):');
  for (const b of existentes.filter((x) => !sistema.includes(x))) console.log('  - ' + b + (bases.includes(b) ? '   ← de QASO SYSTEM (ya existe)' : ''));
  const [usuarios] = await c.query("SELECT user, host, plugin, account_locked FROM mysql.user WHERE user NOT LIKE 'mysql.%' ORDER BY user, host");
  console.log('\nUsuarios de MySQL:');
  const propios = [e.migrador.usuario, e.app.usuario];
  for (const u of usuarios) {
    console.log('  - ' + u.user + '@' + u.host + ' (' + u.plugin + (u.account_locked === 'Y' ? ', bloqueado' : '') + ')' +
      (propios.includes(u.user) ? '   ← de QASO SYSTEM (ya existe)' : ''));
  }
  const choques = bases.filter((b) => existentes.includes(b));
  console.log('\n' + (choques.length
    ? 'Atención: ya existen ' + choques.join(', ') + '. Revise que sean de QASO SYSTEM antes de configurar.'
    : 'Las bases de QASO SYSTEM (' + bases.join(', ') + ') todavía no existen: se pueden crear sin tocar nada más.'));
}

if (require.main === module) {
  const revisando = process.argv.includes('--revisar');
  // Con --sql la salida es solo SQL (va directo a «mysql»): ningún mensaje más
  const soloSql = process.argv.includes('--sql');
  main().then(() => { if (!soloSql) console.log(revisando ? '\nRevisión terminada: no se cambió nada.' : 'Servidor configurado.'); }).catch((err) => {
    console.error('ERROR: ' + err.message);
    process.exitCode = 1;
  });
}

module.exports = { basesDe, sentencias };
