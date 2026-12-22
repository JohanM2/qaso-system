// Pruebas unitarias: piezas de seguridad y utilidades, sin base de datos.
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cargarConfig } from '../src/config.js';
import { patronLike } from '../src/bd.js';
import { celdaCsv } from '../src/modulos/inventario.js';
import { delta, estadoDe, redondear } from '../src/modulos/inventario_comun.js';
import { crearClaves, validarClaveNueva } from '../src/seguridad/claves.js';
import { crearControlIntentos } from '../src/seguridad/intentos.js';
import {
  base32Codificar, base32Decodificar, cifrar, codigoDelPaso, descifrar, enlaceOtpauth, generarSecreto, pasoActual, verificarCodigo
} from '../src/seguridad/totp.js';
import { crearReloj, esFechaValida, fechaVista } from '../src/tiempo.js';

describe('TOTP (RFC 6238)', () => {
  // Vectores oficiales del RFC 6238 para SHA-1 con el secreto ASCII "12345678901234567890"
  const secreto = base32Codificar(Buffer.from('12345678901234567890'));
  it.each([
    [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037']
  ])('a los %i segundos el código de 8 dígitos es %s', (t, esperado) => {
    expect(codigoDelPaso(secreto, Math.floor(t / 30), 8)).toBe(esperado);
  });

  it('base32 ida y vuelta, y rechaza caracteres inválidos', () => {
    const datos = crypto.randomBytes(20);
    expect(base32Decodificar(base32Codificar(datos)).equals(datos)).toBe(true);
    expect(base32Codificar(Buffer.from('12345678901234567890'))).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(() => base32Decodificar('ABC1')).toThrow(/base32/);
  });

  it('acepta el código actual y uno de un paso vecino, y rechaza los demás', () => {
    const s = generarSecreto();
    const ahora = 1_800_000_000_000;
    const paso = pasoActual(ahora);
    expect(verificarCodigo(s, codigoDelPaso(s, paso), ahora)).toBe(paso);
    expect(verificarCodigo(s, codigoDelPaso(s, paso - 1), ahora)).toBe(paso - 1);
    expect(verificarCodigo(s, codigoDelPaso(s, paso + 3), ahora)).toBeNull();
    expect(verificarCodigo(s, '12345', ahora)).toBeNull();
    expect(verificarCodigo(s, 'abcdef', ahora)).toBeNull();
  });

  it('el enlace otpauth tiene el formato que leen las aplicaciones autenticadoras', () => {
    expect(enlaceOtpauth('QASO SYSTEM', 'ana', 'ABC')).toBe('otpauth://totp/QASO%20SYSTEM:ana?secret=ABC&issuer=QASO%20SYSTEM&algorithm=SHA1&digits=6&period=30');
  });

  it('el secreto cifrado con AES-256-GCM se descifra y detecta alteraciones', () => {
    const llave = crypto.randomBytes(32);
    const c = cifrar('SECRETO', llave);
    expect(descifrar(c, llave)).toBe('SECRETO');
    c[c.length - 1] ^= 1;
    expect(() => descifrar(c, llave)).toThrow();
    expect(() => descifrar(cifrar('X', llave), crypto.randomBytes(32))).toThrow();
  });
});

describe('Contraseñas (argon2id)', () => {
  const claves = crearClaves({ memoriaKib: 1024, iteraciones: 1 });
  it('genera hashes argon2id distintos para la misma contraseña y los verifica', async () => {
    const a = await claves.hash('MiClave#2026');
    const b = await claves.hash('MiClave#2026');
    expect(a).toMatch(/^\$argon2id\$v=19\$m=1024,t=1,p=1\$/);
    expect(a).not.toBe(b);
    expect(await claves.verificar(a, 'MiClave#2026')).toBe(true);
    expect(await claves.verificar(a, 'otra')).toBe(false);
  });
  it('sin hash (usuario inexistente) responde falso, y un hash dañado no rompe nada', async () => {
    expect(await claves.verificar(null, 'x')).toBe(false);
    expect(await claves.verificar('no-es-un-hash', 'x')).toBe(false);
  });
  it('detecta hashes hechos con otros parámetros para recalcularlos', async () => {
    const fuerte = crearClaves({ memoriaKib: 2048, iteraciones: 2 });
    expect(claves.necesitaRecalcular(await fuerte.hash('x'))).toBe(true);
    expect(claves.necesitaRecalcular(await claves.hash('x'))).toBe(false);
    expect(claves.necesitaRecalcular('basura')).toBe(true);
  });
  it('exige entre 8 y 128 caracteres', () => {
    expect(() => validarClaveNueva('corta')).toThrow(/de 8 a 128/);
    expect(() => validarClaveNueva('x'.repeat(129))).toThrow(/de 8 a 128/);
    expect(() => validarClaveNueva('suficiente')).not.toThrow();
  });
});

describe('Bloqueo por intentos fallidos (usuario + IP)', () => {
  it('bloquea tras el máximo, por combinación usuario+IP, y vence con el tiempo', () => {
    let ahora = 0;
    const c = crearControlIntentos(3, 1000, () => ahora);
    // IP de documentación (RFC 5737): no pertenecen a nadie
    for (let i = 0; i < 3; i++) c.fallo('Admin', '192.0.2.1');
    expect(c.bloqueado('admin', '192.0.2.1')).toBe(true);
    expect(c.bloqueado('admin', '192.0.2.2')).toBe(false);
    ahora = 1001;
    expect(c.bloqueado('admin', '192.0.2.1')).toBe(false);
  });
  it('limpiar y limpiarUsuario quitan los bloqueos', () => {
    const c = crearControlIntentos(1, 60_000, () => 0);
    c.fallo('ana', '192.0.2.1'); c.fallo('ana', '192.0.2.2'); c.fallo('luis', '192.0.2.1');
    c.limpiar('ana', '192.0.2.1');
    expect(c.bloqueado('ana', '192.0.2.1')).toBe(false);
    c.limpiarUsuario('ana');
    expect(c.bloqueado('ana', '192.0.2.2')).toBe(false);
    expect(c.bloqueado('luis', '192.0.2.1')).toBe(true);
  });
});

describe('Fechas en la zona del negocio', () => {
  it('Bogotá es UTC-5 y formatea fecha y hora', () => {
    const r = crearReloj('America/Bogota', () => Date.UTC(2026, 10, 28, 3, 4, 5));
    expect(r.desfase()).toBe('-05:00');
    expect(r.ahora()).toBe('2026-11-27 22:04:05');
    expect(r.hoy()).toBe('2026-11-27');
    expect(crearReloj('Asia/Kolkata', () => 0).desfase()).toBe('+05:30');
  });
  it('valida fechas reales entre 2000 y 2100', () => {
    expect(esFechaValida('2026-02-28')).toBe(true);
    expect(esFechaValida('2024-02-29')).toBe(true);
    for (const f of ['2026-02-31', '2026-13-01', '1999-12-31', '2101-01-01', '26-01-01', 20260101, null]) expect(esFechaValida(f)).toBe(false);
  });
  it('muestra las fechas en formato día/mes/año', () => {
    expect(fechaVista('2026-11-13 19:05:00', true)).toBe('13/11/2026 19:05');
    expect(fechaVista('2026-11-13')).toBe('13/11/2026');
    expect(fechaVista(null)).toBe('');
    expect(fechaVista('texto')).toBe('texto');
  });
});

describe('Reglas del inventario', () => {
  it('suman entradas y restan salidas, incluidos los traslados', () => {
    expect(['INGRESO', 'AJUSTE_POSITIVO', 'TRASLADO_ENTRADA'].map((t) => delta(t, 2))).toEqual([2, 2, 2]);
    expect(['SALIDA', 'AJUSTE_NEGATIVO', 'TRASLADO_SALIDA'].map((t) => delta(t, 2))).toEqual([-2, -2, -2]);
    expect(redondear(0.1 + 0.2)).toBe(0.3);
  });
  it('calcula el estado del stock', () => {
    expect(estadoDe({ activo: false, cantidad: 5, stockMin: 1 })).toBe('Inactivo');
    expect(estadoDe({ activo: true, cantidad: 0, stockMin: 1 })).toBe('Sin Stock');
    expect(estadoDe({ activo: true, cantidad: 1, stockMin: 1 })).toBe('Stock Bajo');
    expect(estadoDe({ activo: true, cantidad: 1, stockMin: 0 })).toBe('Normal');
  });
  it('las celdas CSV neutralizan fórmulas y escapan comillas', () => {
    expect(celdaCsv('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(['+1', '-1', '@g', '\tx'].map(celdaCsv)).toEqual(['"\'+1"', '"\'-1"', '"\'@g"', '"\'\tx"']);
    expect(celdaCsv(null)).toBe('""');
  });
  it('los comodines de LIKE se buscan literalmente', () => {
    expect(patronLike('50%_a\\b')).toBe('%50\\%\\_a\\\\b%');
    expect(patronLike('P0', 'empieza')).toBe('P0%');
  });
});

describe('Configuración', () => {
  it('rechaza una llave de cifrado inválida, con un mensaje claro', () => {
    expect(() => cargarConfig({ DB_NOMBRE: 'qaso_pruebas', TOTP_CLAVE_CIFRADO: 'corta' })).toThrow(/TOTP_CLAVE_CIFRADO/);
  });
  it('en producción exige cookie segura y orígenes permitidos', () => {
    expect(() => cargarConfig({ NODE_ENV: 'production', COOKIE_SEGURA: 'false' })).toThrow(/COOKIE_SEGURA/);
    expect(() => cargarConfig({ NODE_ENV: 'production', COOKIE_SEGURA: 'true', ORIGENES_PERMITIDOS: '' })).toThrow(/ORIGENES_PERMITIDOS/);
  });
  it('rechaza zonas horarias inexistentes', () => {
    expect(() => cargarConfig({ ZONA_HORARIA: 'Marte/Olympus' })).toThrow(/Zona horaria/);
  });
  it('la documentación se apaga por defecto en producción', () => {
    const cfg = cargarConfig({ NODE_ENV: 'production', COOKIE_SEGURA: 'true', ORIGENES_PERMITIDOS: 'https://qaso.ejemplo.test', DOCUMENTACION_API: undefined });
    expect(cfg.documentacionApi).toBe(false);
  });
  it('el socket local de MySQL es opcional y debe ser una ruta absoluta', () => {
    expect(cargarConfig({ DB_SOCKET: '' }).bd.socket).toBeNull();
    expect(cargarConfig({ DB_SOCKET: '  /var/lib/mysql/mysql.sock ' }).bd.socket).toBe('/var/lib/mysql/mysql.sock');
    expect(() => cargarConfig({ DB_SOCKET: 'mysql.sock' })).toThrow(/DB_SOCKET/);
  });
});
