/* Componente de LÓGICA de la hoja "Cuentas predeterminadas", que se abre desde
   Ajustes. */

import { useHiloStore } from '../../../../app/store-context';
import { DefaultAccountsModal } from '../components/DefaultAccountsModal';

export type DefaultAccountsContainerProps = {
  desktop?: boolean;
};

export function DefaultAccountsContainer({ desktop }: DefaultAccountsContainerProps) {
  const open = useHiloStore((s) => s.defaultAccountsModalOpen);
  const accounts = useHiloStore((s) => s.accounts);
  const setDefaultAccount = useHiloStore((s) => s.setDefaultAccount);
  const setOpen = useHiloStore((s) => s.setDefaultAccountsModalOpen);
  if (!open) return null;

  return (
    <DefaultAccountsModal
      accounts={accounts}
      onSelect={setDefaultAccount}
      onClose={() => setOpen(false)}
      desktop={desktop}
    />
  );
}
