/* Las cuentas predeterminadas del formulario de movimiento.

   La marca vive en la propia cuenta (`Account.defaultFor`), no en una colección
   de preferencias: así viaja con ella a los demás dispositivos y al respaldo, y
   al borrar la cuenta desaparece sola. Sin marca, manda el orden de la lista,
   como siempre. */

import type { Account, AccountDefaultRole } from '../../../shared/domain/types';

/** La cuenta marcada para ese uso. Si dos dispositivos marcaron una distinta
 *  sin señal pueden quedar dos: gana la primera de la lista. */
export const findDefaultAccount = (accounts: Account[], role: AccountDefaultRole): Account | undefined =>
  accounts.find(a => a.defaultFor?.includes(role));

/** La misma lista con la predeterminada al frente y el resto en su orden. */
export function withDefaultFirst(accounts: Account[], role: AccountDefaultRole): Account[] {
  const preferred = findDefaultAccount(accounts, role);
  return preferred ? [preferred, ...accounts.filter(a => a !== preferred)] : accounts;
}
