/* El slice de movimientos: acciones, no campos.

   `transactions`/`tombstones` viven en `data-slice` (se persisten) y
   `sheetOpen`/`formType`/`editingId`/`form` en `ui-slice` (son efímeros). Este
   slice solo aporta las acciones que los mueven, y es el ÚNICO lugar de la
   feature que llama `runRIO`: aquí muere la mónada. */

import type { StateCreator } from 'zustand';
import type { Deps } from '../../../app/dependencies';
import { runRIO } from '../../../app/run';
import type { HiloStore } from '../../../app/store';
import type { Transaction, TransactionBreakdown, TransactionType } from '../../../shared/domain/types';
import { appendBreakdownLine } from '../application/breakdown-lines';
import type { BreakdownLineKind } from '../application/breakdown-lines';
import { deleteTransaction, resetTransactions } from '../application/delete-transaction';
import { saveTransaction } from '../application/save-transaction';
import { appendPayment } from '../application/split-lines';
import { breakdownToDraft } from '../domain/breakdown';
import { initialFormState } from '../domain/form';
import type { TransactionFormDraft } from '../domain/form';
import { allocatePayment, findSplitGroup, implodeSplit } from '../domain/split-payment';

export type TransactionsSlice = {
  /** Abre la hoja en blanco para el tipo dado. */
  openAddSheet: (type: TransactionType) => void;
  /** Abre la hoja sembrada con un movimiento existente. Si es una pierna de un
   *  ticket dividido, abre el ticket completo. */
  openEditSheet: (txn: Transaction) => void;
  /** Abre la hoja de alta con un borrador ya lleno (p. ej. el de un ticket
   *  escaneado). No sabe de dónde viene: solo que aún no es un movimiento. */
  openPrefilledSheet: (type: TransactionType, form: TransactionFormDraft) => void;
  closeSheet: () => void;
  /** Cambia de pestaña conservando el importe ya tecleado (y, entre gasto y
   *  transferencia, el ticket: desglose, tienda, fecha, concepto, categoría). */
  switchFormType: (type: TransactionType) => void;
  /** Agrega un renglón o un descuento vacío al desglose del borrador (lo abre
   *  si no había). El id lo pone el caso de uso. */
  addBreakdownLine: (kind: BreakdownLineKind) => void;
  /** Agrega un pago extra al borrador (empieza a dividirlo si no lo estaba). */
  addPayment: () => void;
  /** Reparte los productos del desglose a un pago, hasta cubrir su monto. */
  autoAllocatePayment: (paymentId: string) => void;

  saveTransaction: (payload: TransactionFormDraft) => void;
  deleteTransaction: (id: string) => void;
  /** Borra todos los movimientos (el botón de Ajustes). No cierra ninguna hoja. */
  resetTransactions: () => void;
};

/** El estado que deja la hoja cerrada. Se compone dentro del mismo `set` que
 *  guarda, para que la persistencia se dispare una sola vez. */
const sheetClosed = { sheetOpen: false, form: null, editingId: null } as const;

export const createTransactionsSlice =
  (deps: Deps): StateCreator<HiloStore, [], [], TransactionsSlice> =>
  (set, get) => ({
    openAddSheet: (type) => {
      const { accounts, categories } = get();
      set({
        editingId: null,
        formType: type,
        form: initialFormState(type, accounts, categories),
        sheetOpen: true,
      });
    },

    openEditSheet: (txn) => {
      const group = findSplitGroup(get().transactions, txn);
      if (group) {
        set({
          editingId: group.main.id,
          formType: group.main.type,
          form: implodeSplit(group),
          sheetOpen: true,
        });
        return;
      }
      // El desglose guardado lleva números; el borrador, strings de input. Un
      // ingreso no lleva desglose y su borrador no gana la clave.
      const { breakdown, ...rest } = txn as Transaction & { breakdown?: TransactionBreakdown | null };
      set({
        editingId: txn.id,
        formType: txn.type,
        // El importe se vuelve string: el borrador es lo que teclea el usuario.
        form: {
          ...rest,
          amount: String(txn.amount),
          ...(txn.type === 'income' ? {} : { breakdown: breakdownToDraft(breakdown) }),
        },
        sheetOpen: true,
      });
    },

    openPrefilledSheet: (type, form) => {
      set({ editingId: null, formType: type, form, sheetOpen: true });
    },

    closeSheet: () => set({ ...sheetClosed }),

    switchFormType: (type) => {
      const { accounts, categories, form, formType } = get();
      const fresh = initialFormState(type, accounts, categories);
      if (!form) { set({ formType: type, form: fresh }); return; }
      // Conservar el importe es deliberado: teclearlo y luego caer en cuenta de
      // que era un ingreso y no un gasto es el caso común.
      const next = { ...fresh, amount: form.amount };
      /* Gasto y transferencia marcada como gasto son el mismo ticket pagado de
         dos formas (con la cuenta, o con una tarjeta que en Hilo es otra
         cuenta): cambiar entre ellos no debe tirar lo ya capturado — y un
         ticket escaneado llega como gasto. Con desglose, la transferencia
         queda marcada como gasto, que es el único modo que lo admite. */
      const ticketType = (t: TransactionType) => t === 'expense' || t === 'transfer';
      if (ticketType(formType) && ticketType(type) && formType !== type) {
        Object.assign(next, {
          date: form.date,
          description: form.description,
          store: form.store,
          categoryId: form.categoryId || fresh.categoryId,
          breakdown: form.breakdown ?? null,
          ...(form.payments ? { payments: form.payments } : {}),
          ...(type === 'transfer' && (form.breakdown || form.payments) ? { taggedAsExpense: true } : {}),
        });
      }
      set({ formType: type, form: next });
    },

    addBreakdownLine: (kind) => {
      const { form } = get();
      if (!form) return;
      set({ form: runRIO(appendBreakdownLine(form, kind), deps) });
    },

    addPayment: () => {
      const { form } = get();
      if (!form) return;
      set({ form: runRIO(appendPayment(form), deps) });
    },

    autoAllocatePayment: (paymentId) => {
      const { form } = get();
      if (!form) return;
      set({ form: allocatePayment(form, paymentId) });
    },

    saveTransaction: (payload) => {
      const { transactions, tombstones, formType, editingId } = get();
      const result = runRIO(
        saveTransaction({ transactions, tombstones, formType, editingId }, payload),
        deps,
      );
      set({
        transactions: result.transactions,
        tombstones: result.tombstones,
        toast: result.toast,
        ...sheetClosed,
      });
    },

    deleteTransaction: (id) => {
      const { transactions, tombstones } = get();
      const result = runRIO(deleteTransaction({ transactions, tombstones }, id), deps);
      set({
        transactions: result.transactions,
        tombstones: result.tombstones,
        toast: result.toast,
        ...sheetClosed,
      });
    },

    // Sin todo el historial solo borraría los meses ya cargados.
    resetTransactions: () => get().whenHistoryReady(() => {
      const { transactions, tombstones } = get();
      const result = runRIO(resetTransactions({ transactions, tombstones }), deps);
      set({
        transactions: result.transactions,
        tombstones: result.tombstones,
        toast: result.toast,
      });
    }),
  });
