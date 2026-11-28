/* Casos de uso de borrado. Los dos dejan lápidas: sin ellas, el dispositivo con
   el que sincronices después vería los movimientos "ausentes" y no "borrados",
   y el merge te los devolvería (ver CLAUDE.md, sync). */

import type { ReaderIO } from 'fp-ts/ReaderIO';
import type { Deps } from '../../../app/dependencies';
import type { Tombstone, Transaction } from '../../../shared/domain/types';
import { findSplitGroup } from '../domain/split-payment';

export type DeleteTransactionResult = {
  transactions: Transaction[];
  tombstones: Tombstone[];
  toast: string;
};

export type TransactionsState = {
  transactions: Transaction[];
  tombstones: Tombstone[];
};

/** Borrar una pierna de un ticket dividido borra el ticket entero: una lápida
 *  por pierna. */
export const deleteTransaction =
  (state: TransactionsState, id: string): ReaderIO<Deps, DeleteTransactionResult> =>
  (deps) =>
  () => {
    const txn = state.transactions.find((t) => t.id === id);
    const group = txn ? findSplitGroup(state.transactions, txn) : null;
    const ids = group ? [...new Set([id, group.main.id, ...group.extras.map((t) => t.id)])] : [id];
    const now = deps.clock();
    return {
      transactions: state.transactions.filter((t) => !ids.includes(t.id)),
      tombstones: [...state.tombstones, ...ids.map((x) => ({ id: x, deletedAt: now }))],
      toast: 'Movimiento eliminado',
    };
  };

/** Borra TODOS los movimientos (el botón de Ajustes). Una lápida por cada uno,
 *  todas con el mismo instante. */
export const resetTransactions =
  (state: TransactionsState): ReaderIO<Deps, DeleteTransactionResult> =>
  (deps) =>
  () => {
    const now = deps.clock();
    return {
      transactions: [],
      tombstones: [...state.tombstones, ...state.transactions.map((t) => ({ id: t.id, deletedAt: now }))],
      toast: 'Movimientos borrados',
    };
  };
