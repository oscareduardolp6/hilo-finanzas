import { formatDateLabel } from './dates';

/** Agrupa por día en `[etiqueta, movimientos][]`, ya ordenado de más nuevo a más
 *  viejo (por fecha, y `createdAt` como desempate dentro del mismo día).
 *
 *  Con `limit` solo se agrupan los primeros: formatear la fecha es lo caro, y no
 *  tiene caso pagarlo por movimientos que no se van a pintar. */
export function groupByDate<T extends { date: string; createdAt?: number }>(
  list: readonly T[],
  limit = Infinity,
): Array<[string, T[]]> {
  const sorted = [...list]
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, limit);
  const groups: Array<[string, T[]]> = [];
  let currentLabel: string | null = null;
  let currentList: T[] | null = null;
  let lastDate: string | null = null;
  let label = '';
  for (const t of sorted) {
    if (t.date !== lastDate) {
      label = formatDateLabel(t.date);
      lastDate = t.date;
    }
    // `currentList === null` solo puede darse en la primera vuelta, cuando
    // `currentLabel` también es null; está para que el tipo sea no-nulo abajo.
    if (label !== currentLabel || currentList === null) {
      currentLabel = label;
      currentList = [];
      groups.push([label, currentList]);
    }
    currentList.push(t);
  }
  return groups;
}
