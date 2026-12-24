/* Transferencias registradas que todavía no se hacen en el banco ("por
   transferir"). Cuentan como gasto desde que se registran, pero no mueven el
   saldo de ninguna cuenta hasta consolidarlas. */

import type { Transaction, TransferTransaction } from './types';

export const isPending = (t: Transaction): t is TransferTransaction & { pending: true } =>
  t.type === 'transfer' && t.pending === true;
