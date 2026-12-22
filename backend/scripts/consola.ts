// Utilidades para los comandos de consola.
import readline from 'node:readline';

/** Lee los argumentos con forma --nombre=valor o --bandera. */
export function argumentos(): Record<string, string | true> {
  const r: Record<string, string | true> = {};
  for (const a of process.argv.slice(2)) {
    const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (m) r[m[1]] = m[2] ?? true;
  }
  return r;
}

/** Pide un texto sin mostrarlo en pantalla (para contraseñas). */
export function pedirOculto(pregunta: string): Promise<string> {
  return new Promise((resolver) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const salida = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let mostrando = true;
    salida._writeToOutput = (s: string) => { if (mostrando) salida.output.write(s); else if (s.includes('\n')) salida.output.write('\n'); };
    rl.question(pregunta, (respuesta) => { rl.close(); resolver(respuesta); });
    mostrando = false;
  });
}
