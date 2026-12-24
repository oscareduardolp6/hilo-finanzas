/* Cuánto falta transferir, por ruta (origen → destino).

   No se guarda ningún total: se deriva de las transferencias con la marca
   `pending`. Una ruta es una sola transferencia en el banco, aunque cubra varios
   gastos. También lo usa el MCP (`mcp/`): sin React ni Firebase. */

import { isPending } from '../../../shared/domain/pending';
import type { Transaction, TransferTransaction } from '../../../shared/domain/types';

export type PendingRoute = {
  key: string;
  fromAccountId: string;
  toAccountId: string;
  total: number;
  /** Del más reciente al más viejo. */
  transactions: TransferTransaction[];
};

/** Suma en centavos: varios montos con decimales no dan exacto en coma flotante. */
export const sumAmounts = (transactions: readonly Transaction[]): number =>
  transactions.reduce((s, t) => s + Math.round((Number(t.amount) || 0) * 100), 0) / 100;

export function computePendingRoutes(transactions: readonly Transaction[]): PendingRoute[] {
  const byRoute = new Map<string, TransferTransaction[]>();
  for (const t of transactions) {
    if (!isPending(t)) continue;
    const key = JSON.stringify([t.fromAccountId, t.toAccountId]);
    const list = byRoute.get(key);
    if (list) list.push(t);
    else byRoute.set(key, [t]);
  }
  return [...byRoute].map(([key, list]) => ({
    key,
    fromAccountId: list[0]!.fromAccountId,
    toAccountId: list[0]!.toAccountId,
    total: sumAmounts(list),
    transactions: list.sort((a, b) =>
      (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0)),
  }));
}
