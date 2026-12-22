/* La finalización manual en el avance de un plan. El resto de
   `computePlanProgress` lo cubre `test/unit/domain.test.js`. */

import { describe, it, expect } from 'vitest';
import type { InstallmentPlan, Transaction } from '../../../shared/domain/types';
import { computePlanProgress, isClosedShort } from './progress';

const plan: InstallmentPlan = {
  id: 'p', description: 'Laptop', totalAmount: 900, installmentsCount: 6,
  categoryId: 'compras', startDate: '2026-01-01',
};
const abono = (amount: number) => ({
  id: 't', type: 'expense', date: '2026-01-10', amount, description: '',
  accountId: 'a', categoryId: 'compras', installmentPlanId: 'p',
} as Transaction);

const avance = (p: InstallmentPlan, amount: number) => computePlanProgress([p], [abono(amount)])['p']!;

describe('plan finalizado a mano', () => {
  it('cuenta como liquidado, pero sus montos siguen siendo los reales', () => {
    const cerrado = { ...plan, completedAt: 1 };
    const prog = avance(cerrado, 899.5);

    expect(prog).toMatchObject({ isPaidOff: true, paid: 899.5, remaining: 0.5 });
    expect(prog.pct).toBeLessThan(1);
    expect(isClosedShort(cerrado, prog)).toBe(true);
  });

  it('sin el campo (dato viejo) o reabierto (`null`) sigue activo', () => {
    expect(avance(plan, 899.5).isPaidOff).toBe(false);
    expect(avance({ ...plan, completedAt: null }, 899.5).isPaidOff).toBe(false);
  });

  it('si los abonos ya cubren el total, no cuenta como cerrado con faltante', () => {
    const cerrado = { ...plan, completedAt: 1 };
    expect(isClosedShort(cerrado, avance(cerrado, 900))).toBe(false);
  });
});
