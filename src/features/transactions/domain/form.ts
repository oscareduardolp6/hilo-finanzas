/* El BORRADOR del formulario de movimiento.

   No es un `Transaction`: los inputs producen strings (`amount`, `size`…) y
   varios campos están a medio llenar mientras se escribe. Se convierte en
   movimiento al guardar, en `to-transaction.ts`.

   Todos los campos van opcionales porque cada tipo de movimiento usa un
   subconjunto distinto, y porque al editar el borrador se siembra con el
   movimiento entero (`{ ...txn, amount: String(txn.amount) }`), que trae
   campos que el formulario no toca. */

import { todayIso } from '../../../shared/domain/dates';
import type { Account, Category, TransactionType } from '../../../shared/domain/types';
import { findDefaultAccount, withDefaultFirst } from '../../accounts/domain/default-accounts';
import type { BreakdownDraft } from './breakdown';

/** Lo que un pago extra cubre de un concepto del desglose. `amount: null` = el
 *  concepto completo (así editar su monto no deja la asignación desfasada). */
export type PaymentItemRef = {
  itemId: string;
  amount: number | null;
};

/** Un pago extra de un ticket dividido. El pago principal no está aquí: es el
 *  formulario de siempre, y se queda con el resto. */
export type PaymentDraft = {
  /** El id que tendrá su movimiento. */
  id: string;
  kind: 'account' | 'person';
  accountId: string | null;
  payerName: string;
  amount: string;
  items: PaymentItemRef[];
};

export type TransactionFormDraft = {
  date: string;
  description: string;
  /** String, no número: es el valor crudo del `<input>`. */
  amount: string;
  store?: string | null;
  accountId?: string;
  categoryId?: string | null;
  fromAccountId?: string;
  toAccountId?: string;
  taggedAsExpense?: boolean;
  /** La transferencia aún no se hace en el banco. Ausente = nunca se tocó. */
  pending?: boolean | null;
  installmentPlanId?: string | null;
  benefitProgramId?: string | null;
  size?: string | null;
  brand?: string | null;
  quantity?: string | null;
  /** El desglose del ticket, opt-in: `null`/ausente = sin desglose. Solo en
   *  gasto simple y transferencia marcada como gasto, nunca en MSI. */
  breakdown?: BreakdownDraft | null;
  /** Los pagos extra de un ticket dividido: `null`/ausente = sin dividir. Mismas
   *  condiciones que el desglose. */
  payments?: PaymentDraft[] | null;
  /* Presentes solo al editar, sembrados desde el movimiento. */
  id?: string;
  type?: TransactionType;
  createdAt?: number;
  updatedAt?: number;
};

/** El borrador en blanco para un tipo de movimiento: preselecciona la cuenta
 *  predeterminada de ese uso (o la primera, si no hay) y la primera categoría
 *  del tipo correspondiente. */
export function initialFormState(
  type: TransactionType,
  accounts: Account[],
  categories: Category[],
): TransactionFormDraft {
  const expenseCats = categories.filter(c => c.type === 'expense');
  const incomeCats = categories.filter(c => c.type === 'income');
  const base = { date: todayIso(), description: '', amount: '', store: '' };
  if (type === 'expense') {
    return { ...base, accountId: withDefaultFirst(accounts, 'expense')[0]?.id ?? '', categoryId: expenseCats[0] ? expenseCats[0].id : '', installmentPlanId: null, size: '', brand: '', quantity: '', breakdown: null };
  }
  if (type === 'income') {
    return {
      ...base,
      accountId: accounts[0] ? accounts[0].id : '',
      categoryId: incomeCats[0] ? incomeCats[0].id : '',
      benefitProgramId: null,
    };
  }
  /* Transferencia: cada lado sale con su predeterminada. El que no tenga toma
     la primera cuenta que no sea la del otro; con una sola cuenta, los dos caen
     en ella. */
  const from = findDefaultAccount(accounts, 'transferFrom')
    ?? accounts.find(a => a !== findDefaultAccount(accounts, 'transferTo'))
    ?? accounts[0];
  const to = withDefaultFirst(accounts, 'transferTo').find(a => a !== from) ?? from;
  return { ...base, fromAccountId: from?.id ?? '', toAccountId: to?.id ?? '', taggedAsExpense: false, categoryId: '', installmentPlanId: null, size: '', brand: '', quantity: '', breakdown: null };
}
