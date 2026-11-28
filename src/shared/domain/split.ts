/* Lecturas mínimas de un ticket dividido. En `shared/` porque también las usa
   `TransactionRow` (shared/ui). */

import type { SplitLink, Transaction } from './types';

/** La liga del ticket dividido, si la tiene. Lectura laxa: el campo no existe en
 *  registros viejos y solo gasto/transferencia lo llevan. */
export function getSplit(t: Transaction): SplitLink | null {
  if (t.type === 'income') return null;
  return t.split?.groupId ? t.split : null;
}

/** Gasto que pagó otra persona: cuenta como gasto pero no toca ningún saldo.
 *  Se exige que no tenga cuenta: si una versión vieja de la app le asignó una,
 *  esa cuenta sí lo resta, y todas las vistas tienen que coincidir. */
export function isPaidByOther(t: Transaction): boolean {
  return t.type === 'expense' && !!t.paidBy && !t.accountId;
}
