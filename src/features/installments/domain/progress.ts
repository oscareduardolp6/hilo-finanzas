/* El avance de un plan MSI NO se guarda: se deriva sumando sus abonos.

   Por eso admite pagos parciales y desiguales — el progreso es por monto, no por
   número de pagos. Se migra ya (y no en el paso 5) porque el formulario de
   movimiento necesita pintar el avance al elegir plan, y una feature puede
   importar el `domain/` de otra pero no su `ui/`. */

import type { Effect } from '../../../shared/domain/effect';
import type { InstallmentPlan, PlanProgress, Transaction } from '../../../shared/domain/types';

export type { PlanProgress };

/** Margen de medio centavo: sumar pagos en punto flotante no da exacto. */
const EPSILON = 0.005;

export function computePlanProgress(
  installmentPlans: InstallmentPlan[],
  transactions: Transaction[],
  /** Lo abonado en movimientos que aún no se cargan (centavos). */
  missing?: Effect | null,
): Record<string, PlanProgress> {
  const map: Record<string, PlanProgress> = {};
  for (const p of installmentPlans) {
    // Un gasto simple también abona, no solo una transferencia: no todo pago de
    // MSI pasa por una segunda cuenta de "tarjeta".
    const paid = transactions
      .filter(t => (t.type === 'transfer' || t.type === 'expense') && t.installmentPlanId === p.id)
      .reduce((s, t) => s + t.amount, (missing?.plans[p.id] ?? 0) / 100);
    const per = p.installmentsCount > 0 ? p.totalAmount / p.installmentsCount : 0;
    const installmentsPaid = per > 0 ? paid / per : 0;
    const remaining = Math.max(p.totalAmount - paid, 0);
    const pct = p.totalAmount > 0 ? Math.min(paid / p.totalAmount, 1) : 0;
    // Finalizar a mano solo cambia esto: `paid`, `remaining` y `pct` siguen
    // siendo los reales, para poder mostrar con cuánto pendiente se cerró.
    const isPaidOff = !!p.completedAt || (p.totalAmount > 0 && paid >= p.totalAmount - EPSILON);
    map[p.id] = { paid, per, installmentsPaid, remaining, pct, isPaidOff };
  }
  return map;
}

/** Está liquidado solo porque se finalizó a mano: sus abonos no llegan al total.
 *  Si después se cubre el total, ya no hay nada que reabrir. */
export function isClosedShort(plan: InstallmentPlan, progress: PlanProgress): boolean {
  return !!plan.completedAt && progress.remaining > EPSILON;
}
