/* Lo que se cuida aquí es que el resumen diga lo mismo que Inicio, mes por mes, y
   que sus partes sumen el total. */

import { describe, expect, it } from 'vitest';
import type { Category, Transaction } from '../../../shared/domain/types';
import { computeCategoryTotals, computeTotalExpense, computeTotalIncome } from '../../dashboard/domain/totals';
import { computeSpendingSummary } from './spending-summary';

const category = (id: string, type: 'expense' | 'income' = 'expense', extra: Partial<Category> = {}): Category =>
  ({ id, name: id, icon: 'x', color: '#000', type, ...extra });
const categories = [
  category('comida'), category('regalos'), category('tdc', 'expense', { excludeFromTotals: true }),
  category('sueldo', 'income'), category('descuentos', 'income', { name: 'Descuentos' }),
  category('reembolso', 'income', { excludeFromTotals: true }),
];

let n = 0;
const base = (amount: number, date: string) => ({ id: `t${(n += 1)}`, amount, date, description: '' });
const gasto = (amount: number, date: string, extra: object = {}) =>
  ({ ...base(amount, date), type: 'expense', accountId: 'nu', categoryId: 'comida', ...extra }) as Transaction;
const ingreso = (amount: number, date: string, categoryId = 'sueldo') =>
  ({ ...base(amount, date), type: 'income', accountId: 'nu', categoryId }) as Transaction;
const transferencia = (amount: number, date: string, extra: object = {}) =>
  ({ ...base(amount, date), type: 'transfer', fromAccountId: 'nu', toAccountId: 'amex', taggedAsExpense: false, categoryId: null, ...extra }) as Transaction;
const renglon = (amount: number, categoryId: string | null) =>
  ({ id: `i${(n += 1)}`, description: 'x', amount, quantity: null, unitPrice: null, categoryId, size: null, brand: null });

const transactions: Transaction[] = [
  gasto(100.1, '2026-10-01', { store: 'OXXO' }),
  gasto(50.2, '2026-10-02', { store: 'Oxxo' }),
  gasto(20, '2026-10-03', { store: ' oxxo ' }),
  gasto(20, '2026-10-03', { store: 'Oxxo' }),
  gasto(30, '2026-10-03', { store: 'OXXO Centro' }),
  gasto(9000, '2026-10-04', { categoryId: 'tdc', store: 'Banco' }),
  ingreso(20000, '2026-10-15'),
  ingreso(35, '2026-10-15', 'descuentos'),
  ingreso(400, '2026-10-16', 'reembolso'),
  transferencia(700, '2026-10-20'),
  transferencia(300, '2026-11-05', { taggedAsExpense: true, categoryId: 'regalos' }),
  transferencia(80, '2026-11-06', { taggedAsExpense: true }),
  gasto(150, '2026-11-07', { installmentPlanId: 'tv' }),
  // Un ticket: 200 a precio de lista, 26 de descuento, una parte excluida.
  gasto(174, '2026-11-08', {
    store: 'Súper',
    breakdown: { items: [renglon(120, null), renglon(50, 'regalos'), renglon(30, 'tdc')], discounts: [{ id: 'd', label: 'Amex', amount: 26, categoryId: null, benefitProgramId: null }] },
  }),
  // Un ticket dividido entre dos; lo de Ana cuenta como gasto.
  gasto(60, '2026-11-09', { store: 'Fonda', split: { groupId: 'g', role: 'main' } }),
  gasto(40, '2026-11-09', { store: 'Fonda', split: { groupId: 'g', role: 'extra' }, accountId: '', paidBy: 'Ana' }),
  // Un descuento mayor que lo gastado en su categoría: la dona no la pinta.
  gasto(90, '2026-12-01', { breakdown: { items: [], discounts: [{ id: 'd', label: 'x', amount: 10, categoryId: 'regalos', benefitProgramId: null }] } }),
  gasto(15, '2026-12-02', { categoryId: 'fantasma' }),
  gasto(5, '2025-01-01'),
];
const months = ['2026-09', '2026-10', '2026-11', '2026-12'];
const summary = computeSpendingSummary(transactions, categories, months);
const inMonth = (m: string) => transactions.filter((t) => t.date.startsWith(m));
const add = (values: number[]) => values.reduce((s, x) => s + x, 0);

describe('computeSpendingSummary', () => {
  it.each(months)('%s da lo mismo que Inicio', (m) => {
    const i = months.indexOf(m);
    expect(summary.months[i]).toMatchObject({
      month: m, transactionCount: inMonth(m).length,
      expense: computeTotalExpense(inMonth(m), categories), income: computeTotalIncome(inMonth(m), categories),
    });
    const shown = summary.categories.filter((c) => c.byMonth[i] !== 0).map((c) => [c.id, c.byMonth[i]]);
    expect(Object.fromEntries(shown)).toEqual(Object.fromEntries(computeCategoryTotals(inMonth(m), categories).map((c) => [c.id, c.total])));
  });

  it('categorías y tiendas suman el gasto de cada mes y del periodo', () => {
    const total = add(summary.months.map((m) => m.expense));
    summary.months.forEach((m, i) => {
      expect(add(summary.categories.map((c) => c.byMonth[i]!)) + summary.uncategorized.byMonth[i]!).toBeCloseTo(m.expense, 6);
    });
    expect(add(summary.categories.map((c) => c.total)) + summary.uncategorized.total).toBeCloseTo(total, 6);
    expect(add(summary.stores.map((s) => s.total)) + summary.withoutStore.total).toBeCloseTo(total, 6);
    // Una transferencia sin categoría, y el descuento que se pasó de su categoría.
    expect(summary.uncategorized.byMonth.map((x) => Math.round(x))).toEqual([0, 0, 80, -10]);
  });

  it('lo excluido no suma, pero se informa', () => {
    expect(summary.excluded).toEqual([
      { id: 'tdc', name: 'tdc', type: 'expense', total: 9030 },
      { id: 'reembolso', name: 'reembolso', type: 'income', total: 400 },
    ]);
    expect(summary.stores.map((s) => s.name)).not.toContain('Banco');
  });

  it('los descuentos: ahorro los del desglose, y aparte los ingresos del escáner original', () => {
    expect(summary.months.map((m) => m.savings)).toEqual([0, 0, 26, 10]);
    expect(summary.months[1]).toMatchObject({ income: 20035, discountIncome: 35 });
  });

  it('un ticket dividido es una compra, y un abono a MSI ninguna', () => {
    // Noviembre: dos transferencias, el súper y la fonda.
    expect(summary.months[2]).toMatchObject({ purchases: 4, installmentPayments: 150 });
    expect(summary.stores.find((s) => s.name === 'Fonda')).toEqual({ name: 'Fonda', total: 100, purchases: 1 });
  });

  it('junta una tienda escrita distinto, con su forma más usada, y no adivina sucursales', () => {
    const oxxo = summary.stores.filter((s) => s.name.toLowerCase().includes('oxxo'));
    expect(oxxo.map((s) => [s.name, Math.round(s.total * 100) / 100, s.purchases])).toEqual([['Oxxo', 190.3, 4], ['OXXO Centro', 30, 1]]);
  });

  it('una categoría borrada no se confunde con otra', () => {
    expect(summary.categories.find((c) => c.id === 'fantasma')).toMatchObject({ name: 'Categoría borrada', total: 15 });
  });

  it('sin movimientos no inventa nada', () => {
    expect(computeSpendingSummary([], [], ['2026-01'])).toEqual({
      months: [{ month: '2026-01', transactionCount: 0, expense: 0, income: 0, discountIncome: 0, purchases: 0, installmentPayments: 0, savings: 0 }],
      categories: [], uncategorized: { total: 0, byMonth: [0] }, stores: [], withoutStore: { total: 0, purchases: 0 }, excluded: [],
    });
  });
});
