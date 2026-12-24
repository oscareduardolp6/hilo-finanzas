/* Componente de LÓGICA del modal de Ajustes "Beneficios y promociones".

   Calcula los dos cortes de fecha fijos que pidió la tarea (mes actual y
   últimos 6 meses) y deriva los totales con `computeBenefitTotals` — el
   componente no ve el store de instalación de MSI ni nada más allá de lo
   que necesita. */

import { useMemo } from 'react';
import { useHiloStore } from '../../../../app/store-context';
import { addMonths, isoFromEpoch, monthKey } from '../../../../shared/domain/dates';
import { HistoryPending } from '../../../../shared/ui/history-pending';
import { SheetOverlay } from '../../../../shared/ui/sheet-overlay';
import { computeBenefitTotals } from '../../domain/totals';
import { BenefitsModal } from '../components/BenefitsModal';

export type BenefitsContainerProps = {
  desktop?: boolean;
};

export function BenefitsContainer({ desktop }: BenefitsContainerProps) {
  const open = useHiloStore((s) => s.benefitsModalOpen);
  const historyReady = useHiloStore((s) => s.historyReady);
  const historyFailed = useHiloStore((s) => s.historyFailed);
  const setOpen = useHiloStore((s) => s.setBenefitsModalOpen);
  if (!open) return null;
  // Los totales son de los últimos 6 meses: no se pueden dar a medias.
  if (!historyReady) {
    return (
      <SheetOverlay onClose={() => setOpen(false)} desktop={desktop}>
        <HistoryPending failed={historyFailed} />
      </SheetOverlay>
    );
  }
  return <BenefitsSheet desktop={desktop} />;
}

function BenefitsSheet({ desktop }: BenefitsContainerProps) {
  const programs = useHiloStore((s) => s.benefitPrograms);
  const accounts = useHiloStore((s) => s.accounts);
  const transactions = useHiloStore((s) => s.transactions);
  const editingProgram = useHiloStore((s) => s.editingBenefitProgram);
  const hideBalances = useHiloStore((s) => s.hideBalances);

  const setOpen = useHiloStore((s) => s.setBenefitsModalOpen);
  const setEditingProgram = useHiloStore((s) => s.setEditingBenefitProgram);
  const saveProgram = useHiloStore((s) => s.saveProgram);
  const deleteProgram = useHiloStore((s) => s.deleteProgram);

  const { totalsThisMonth, totalsLast6Months } = useMemo(() => {
    const now = new Date();
    const thisMonthStart = `${monthKey(now)}-01`;
    const sixMonthsAgo = isoFromEpoch(addMonths(now, -6).getTime());
    return {
      totalsThisMonth: computeBenefitTotals(transactions, programs, thisMonthStart),
      totalsLast6Months: computeBenefitTotals(transactions, programs, sixMonthsAgo),
    };
  }, [transactions, programs]);

  return (
    <BenefitsModal
      programs={programs}
      accounts={accounts}
      totalsThisMonth={totalsThisMonth}
      totalsLast6Months={totalsLast6Months}
      editingProgram={editingProgram}
      onStartEdit={setEditingProgram}
      onSave={saveProgram}
      onDelete={deleteProgram}
      onClose={() => { setOpen(false); setEditingProgram(null); }}
      desktop={desktop}
      hideBalances={hideBalances}
    />
  );
}
