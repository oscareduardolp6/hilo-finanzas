/* Validar lo que manda Claude: ningún campo es de fiar hasta pasar por aquí. */

export type ToolArgs = Readonly<Record<string, unknown>>;

/** Un dato que no se puede aceptar. El mensaje le dice a Claude qué corregir. */
export class InvalidInput extends Error {}

export const reject = (message: string): never => { throw new InvalidInput(message); };

export const SEE_CATALOG = 'Consulta ver_catalogo y usa un id de ahí.';

const MAX_TEXT = 200;

export function text(args: ToolArgs, field: string): string | null {
  const value = args[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return reject(`"${field}" debe ser texto.`);
  if (value.length > MAX_TEXT) return reject(`"${field}" no puede pasar de ${MAX_TEXT} caracteres.`);
  return value.trim() || null;
}

export const required = (args: ToolArgs, field: string): string => text(args, field) ?? reject(`Falta "${field}".`);

/** Ignorar un campo mal escrito haría algo distinto de lo que se pidió. */
export function rejectUnknown(args: ToolArgs, allowed: readonly string[]): void {
  const unknown = Object.keys(args).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) reject(`Campo desconocido: ${unknown.join(', ')}. Se aceptan: ${allowed.join(', ')}.`);
}

/** `AAAA-MM-DD`, y que exista: `2026-02-30` se convierte en marzo, y al regresar
 *  ya no es la misma. */
export function isRealDate(value: string): boolean {
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  return parsed !== null && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
