/**
 * Formateo determinista de fechas para componentes que se renderizan
 * tanto en servidor como en cliente (evita errores de hidratación).
 *
 * `toLocaleDateString()` sin locale/zona explícitos usa los del entorno:
 * el servidor (Docker) suele estar en en-US/UTC y el navegador en es-ES,
 * por lo que el HTML no coincide. Aquí fijamos locale y zona horaria.
 */
const DATE_FORMAT = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Europe/Madrid',
})

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('es-ES', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Madrid',
})

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Fecha corta determinista: dd/mm/aaaa (hora de Madrid). */
export function formatDate(value: string | Date | null | undefined): string {
  const d = toDate(value)
  return d ? DATE_FORMAT.format(d) : ''
}

/** Fecha y hora deterministas: dd/mm/aaaa hh:mm (hora de Madrid). */
export function formatDateTime(value: string | Date | null | undefined): string {
  const d = toDate(value)
  return d ? DATE_TIME_FORMAT.format(d) : ''
}
