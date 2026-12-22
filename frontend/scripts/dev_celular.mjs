// Servidor de desarrollo con HTTPS en la red local, para probar el escáner desde un celular.
//
//   npm run dev:celular
//
// - El celular debe estar en la misma red Wi-Fi que este computador.
// - El certificado es autofirmado: el celular mostrará una advertencia la primera vez; hay que aceptarla.
// - Mientras este comando está abierto, la aplicación se puede abrir desde la red local. Al cerrarlo
//   (Ctrl+C), deja de estarlo. «npm run dev» sigue escuchando solo en este equipo.
// - El backend (npm run dev en backend/) no cambia: sigue en 127.0.0.1 y Vite le reenvía /api.
// - Windows puede preguntar si permite a Node.js usar la red: permítalo solo en redes privadas.
import { spawn } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const direcciones = Object.values(os.networkInterfaces()).flat()
  .filter((i) => i && i.family === 'IPv4' && !i.internal)
  .map((i) => i.address);

console.log('\nQASO SYSTEM · servidor para probar desde el celular (HTTPS, red local)');
if (direcciones.length) {
  for (const d of direcciones) console.log(`  Abra en el celular: https://${d}:5173`);
} else {
  console.log('  No se encontró una red local activa.');
}
console.log('  Cierre con Ctrl+C cuando termine.\n');

const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
const hijo = spawn(process.execPath, [vite], { stdio: 'inherit', env: { ...process.env, QASO_CELULAR: '1' } });
hijo.on('exit', (codigo) => process.exit(codigo ?? 0));
