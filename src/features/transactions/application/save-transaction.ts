/* Caso de uso: crear o editar un movimiento.

   `ReaderIO`: necesita el reloj (marcas de tiempo y el "hoy" por defecto) y,
   al crear, un id. Invocarlo no hace nada — devuelve un valor; el efecto
   ocurre cuando el slice le aplica `runRIO(..., deps)`.

   Un ticket dividido se guarda como varios movimientos (ver
   `domain/split-payment.ts`): este caso de uso crea, actualiza y borra las
   piernas del grupo de una sola vez. */

import type { ReaderIO } from 'fp-ts/ReaderIO';
import type { Deps } from '../../../app/dependencies';
import { isoFromEpoch } from '../../../shared/domain/dates';
import type { Tombstone, Transaction, TransactionType } from '../../../shared/domain/types';
import type { TransactionFormDraft } from '../domain/form';
import { explodeSplit, findSplitGroup, isSplitDraft } from '../domain/split-payment';
import { toTransaction } from '../domain/to-transaction';

export type SaveTransactionInput = {
  transactions: Transaction[];
  /** Para las piernas que dejan de existir al editar un ticket dividido. */
  tombstones?: Tombstone[];
  /** El tipo lo manda la pestaña del formulario, no el borrador. */
  formType: TransactionType;
  /** `null` = alta. */
  editingId: string | null;
};

export type SaveTransactionResult = {
  transactions: Transaction[];
  tombstones: Tombstone[];
  /** Texto exacto del toast: es contrato de los tests de integración. */
  toast: string;
};

export const saveTransaction =
  (state: SaveTransactionInput, payload: TransactionFormDraft): ReaderIO<Deps, SaveTransactionResult> =>
  (deps) =>
  () => {
    const now = deps.clock();
    const today = isoFromEpoch(now);
    const split = isSplitDraft(state.formType, payload)
      ? explodeSplit(state.formType, payload, today)
      : null;
    const fields = split ? split.main : toTransaction(state.formType, payload, today);

    const editing = state.editingId
      ? state.transactions.find((t) => t.id === state.editingId)
      : undefined;
    // Se borró mientras se editaba: no hay nada que actualizar (ni piernas que
    // dejar huérfanas).
    if (state.editingId && !editing) {
      return { transactions: state.transactions, tombstones: state.tombstones ?? [], toast: 'Movimiento actualizado' };
    }
    const group = editing ? findSplitGroup(state.transactions, editing) : null;
    const groupId = split ? group?.groupId ?? deps.idGenerator('split') : null;

    /* `split`/`paidBy` solo se escriben cuando hacen falta: un movimiento sin
       dividir conserva exactamente la forma de siempre, y uno que deja de
       estarlo los borra con `null`. */
    const wasLinked = !!editing && ('split' in editing || 'paidBy' in editing);
    const mainLink = groupId
      ? { split: { groupId, role: 'main' as const } }
      : wasLinked
        ? { split: null, ...(fields.type === 'expense' ? { paidBy: null } : {}) }
        : {};

    // `{ ...t, ...fields }` y no `fields` a secas: conserva `createdAt` y
    // cualquier campo que una versión futura haya añadido al registro.
    const upsert = (prev: Transaction | undefined, next: object, id: string): Transaction =>
      (prev
        ? { ...prev, ...next, updatedAt: now }
        : { ...next, id, createdAt: now, updatedAt: now }) as Transaction;

    const main = upsert(editing, { ...fields, ...mainLink }, editing?.id ?? deps.idGenerator('txn'));

    const previousExtras = new Map<string, Transaction>((group?.extras ?? []).map((t) => [t.id, t]));
    const extras = (split?.extras ?? []).map(({ id, ...leg }) =>
      upsert(previousExtras.get(id), { ...leg, split: { groupId: groupId!, role: 'extra' } }, id));

    const savedIds = new Set(extras.map((t) => t.id));
    const removedIds = new Set([...previousExtras.keys()].filter((id) => !savedIds.has(id)));
    const tombstones = [
      ...(state.tombstones ?? []),
      ...[...removedIds].map((id) => ({ id, deletedAt: now })),
    ];

    if (editing) {
      const updated = new Map([main, ...extras].map((t) => [t.id, t]));
      const added = extras.filter((t) => !previousExtras.has(t.id));
      return {
        transactions: [
          ...state.transactions
            .filter((t) => !removedIds.has(t.id))
            .map((t) => updated.get(t.id) ?? t),
          ...added,
        ],
        tombstones,
        toast: 'Movimiento actualizado',
      };
    }

    return {
      transactions: [...state.transactions, main, ...extras],
      tombstones,
      toast: 'Movimiento agregado',
    };
  };
