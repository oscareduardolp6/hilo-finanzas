/* Caso de uso: agregar un pago extra al borrador (empieza a dividirlo si no lo
   estaba).

   Es caso de uso por lo mismo que `appendBreakdownLine`: el id — que será el de
   su movimiento al guardar — lo pone `deps.idGenerator` y no el render. */

import type { ReaderIO } from 'fp-ts/ReaderIO';
import type { Deps } from '../../../app/dependencies';
import type { TransactionFormDraft } from '../domain/form';

export const appendPayment =
  (form: TransactionFormDraft): ReaderIO<Deps, TransactionFormDraft> =>
  (deps) =>
  () => ({
    ...form,
    payments: [
      ...(form.payments ?? []),
      { id: deps.idGenerator('txn'), kind: 'account', accountId: null, payerName: '', amount: '', items: [] },
    ],
  });
