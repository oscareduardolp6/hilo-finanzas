/* Caso de uso: finalizar a mano un plan MSI, o reabrirlo.

   Para cuando a los abonos les faltan centavos (redondeos del banco) y el plan
   ya está pagado en la práctica. No crea movimientos ni toca montos. */

import type { ReaderIO } from 'fp-ts/ReaderIO';
import type { Deps } from '../../../app/dependencies';
import type { InstallmentPlan } from '../../../shared/domain/types';

export type SetPlanCompletedResult = {
  installmentPlans: InstallmentPlan[];
  toast: string;
};

export const setPlanCompleted =
  (plans: InstallmentPlan[], id: string, completed: boolean): ReaderIO<Deps, SetPlanCompletedResult> =>
  (deps) =>
  () => {
    const now = deps.clock();
    return {
      // `null` y no `undefined` al reabrir: Firestore rechaza `undefined`.
      installmentPlans: plans.map((p) =>
        p.id === id ? { ...p, completedAt: completed ? now : null, updatedAt: now } : p),
      toast: completed ? 'Plan marcado como pagado' : 'Plan reabierto',
    };
  };
