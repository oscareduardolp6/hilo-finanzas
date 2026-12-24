/* Componente de LÓGICA de la hoja "Por transferir", que se abre desde Inicio. */

import { useMemo } from 'react';
import { useHiloStore } from '../../../../app/store-context';
import { computePendingRoutes } from '../../domain/routes';
import { PendingTransfersModal } from '../components/PendingTransfersModal';

export type PendingTransfersContainerProps = {
  desktop?: boolean;
};

export function PendingTransfersContainer({ desktop }: PendingTransfersContainerProps) {
  const open = useHiloStore((s) => s.pendingModalOpen);
  const setOpen = useHiloStore((s) => s.setPendingModalOpen);
  const transactions = useHiloStore((s) => s.transactions);
  const accounts = useHiloStore((s) => s.accounts);
  const categories = useHiloStore((s) => s.categories);
  const historyReady = useHiloStore((s) => s.historyReady);
  const hideBalances = useHiloStore((s) => s.hideBalances);
  const consolidate = useHiloStore((s) => s.consolidate);

  const routes = useMemo(() => (open ? computePendingRoutes(transactions) : []), [open, transactions]);
  if (!open) return null;

  return (
    <PendingTransfersModal
      routes={routes}
      accounts={accounts}
      categories={categories}
      incomplete={!historyReady}
      hideBalances={hideBalances}
      onConsolidate={consolidate}
      onClose={() => setOpen(false)}
      desktop={desktop}
    />
  );
}
