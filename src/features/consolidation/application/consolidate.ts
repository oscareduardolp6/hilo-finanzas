/* Caso de uso: "ya hice esta transferencia en el banco".

   Solo quita la marca de los movimientos que ya existen; con eso sus montos
   empiezan a mover saldos. No crea una transferencia por el total: contaría el
   mismo dinero dos veces. La fecha tampoco cambia, así que cada gasto se queda
   en su mes. */

import type { ReaderIO } from 'fp-ts/ReaderIO';
import type { Deps } from '../../../app/dependencies';
import { isPending } from '../../../shared/domain/pending';
import type { Transaction } from '../../../shared/domain/types';

export type ConsolidateResult = {
  transactions: Transaction[];
  toast: string | null;
};

export const consolidate =
  (transactions: Transaction[], ids: readonly string[]): ReaderIO<Deps, ConsolidateResult> =>
  (deps) =>
  () => {
    const now = deps.clock();
    const chosen = new Set(ids);
    let count = 0;
    const next = transactions.map((t) => {
      if (!chosen.has(t.id) || !isPending(t)) return t;
      count += 1;
      return { ...t, pending: false, updatedAt: now };
    });
    if (count === 0) return { transactions, toast: null };
    return { transactions: next, toast: count === 1 ? 'Movimiento consolidado' : `${count} movimientos consolidados` };
  };
