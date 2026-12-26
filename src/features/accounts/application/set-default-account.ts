/* Caso de uso: elegir (o quitar, con `null`) la cuenta predeterminada para un
   uso del formulario de movimiento.

   Hay una por uso, así que marcar una desmarca a la anterior. Origen y destino
   de una transferencia no pueden ser la misma cuenta: elegirla en un lado la
   quita del otro. Solo se sellan las cuentas que de verdad cambian, que son las
   que se guardan. */

import type { ReaderIO } from 'fp-ts/ReaderIO';
import type { Deps } from '../../../app/dependencies';
import type { Account, AccountDefaultRole } from '../../../shared/domain/types';

const OPPOSITE: Partial<Record<AccountDefaultRole, AccountDefaultRole>> = {
  transferFrom: 'transferTo',
  transferTo: 'transferFrom',
};

export const setDefaultAccount =
  (accounts: Account[], role: AccountDefaultRole, accountId: string | null): ReaderIO<Deps, Account[]> =>
  (deps) =>
  () => {
    const now = deps.clock();
    return accounts.map((a) => {
      const current = a.defaultFor ?? [];
      const next = a.id === accountId
        ? [...current.filter(r => r !== role && r !== OPPOSITE[role]), role]
        : current.filter(r => r !== role);
      const unchanged = next.length === current.length && next.every(r => current.includes(r));
      return unchanged ? a : { ...a, defaultFor: next, updatedAt: now };
    });
  };
