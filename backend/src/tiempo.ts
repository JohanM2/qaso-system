// Fechas y horas en la zona horaria del negocio (por defecto America/Bogota, UTC-5).

export interface Reloj {
  /** Instante actual en milisegundos (se puede reemplazar en las pruebas). */
  ahoraMs(): number;
  /** 'AAAA-MM-DD HH:mm:ss' en la zona del negocio. */
  ahora(): string;
  /** 'AAAA-MM-DD' en la zona del negocio. */
  hoy(): string;
  /** Fecha y hora de un instante dado. */
  formatear(ms: number): string;
  /** Desfase de la zona respecto a UTC, como '-05:00'. */
  desfase(): string;
}

export function crearReloj(zona: string, obtenerMs: () => number = () => Date.now()): Reloj {
  const formato = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const formatear = (ms: number) => {
    const p: Record<string, string> = {};
    for (const x of formato.formatToParts(new Date(ms))) p[x.type] = x.value;
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
  };
  return {
    ahoraMs: obtenerMs,
    ahora: () => formatear(obtenerMs()),
    hoy: () => formatear(obtenerMs()).slice(0, 10),
    formatear,
    desfase: () => {
      const ms = obtenerMs();
      const local = Date.parse(formatear(ms).replace(' ', 'T') + 'Z');
      const minutos = Math.round((local - Math.floor(ms / 1000) * 1000) / 60000);
      const signo = minutos < 0 ? '-' : '+';
      const abs = Math.abs(minutos);
      return signo + String(Math.floor(abs / 60)).padStart(2, '0') + ':' + String(abs % 60).padStart(2, '0');
    }
  };
}

/** ¿Es una fecha real con formato AAAA-MM-DD entre 2000 y 2100? (rechaza el 31 de febrero) */
export function esFechaValida(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [a, mes, dia] = [+m[1], +m[2], +m[3]];
  const f = new Date(Date.UTC(a, mes - 1, dia));
  return f.getUTCFullYear() === a && f.getUTCMonth() === mes - 1 && f.getUTCDate() === dia && a >= 2000 && a <= 2100;
}

/** "2026-11-13 19:05:00" → "13/11/2026 19:05"; "2026-11-13" → "13/11/2026". */
export function fechaVista(s: string | null | undefined, conHora = false): string {
  if (!s) return '';
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return String(s);
  return `${m[3]}/${m[2]}/${m[1]}` + (conHora && m[4] ? ` ${m[4]}:${m[5]}` : '');
}
