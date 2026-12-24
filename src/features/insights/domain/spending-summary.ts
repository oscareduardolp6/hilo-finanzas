/* En qué se va el dinero, mes por mes: lo que se analiza en vez de mandar miles
   de movimientos. Hoy lo usa el MCP (`mcp/`); está aquí para que la app pueda
   dar exactamente las mismas cifras.

   No define ninguna regla propia de qué es gasto: cada mes sale de las funciones
   de Inicio. Sin redondear: eso le toca a quien lo muestra. */

import { normalizeForSearch } from '../../../shared/domain/search';
import { getSplit } from '../../../shared/domain/split';
import type { Category, CategoryType, Transaction } from '../../../shared/domain/types';
import { computeCategoryTotals, computeTotalExpense, computeTotalIncome } from '../../dashboard/domain/totals';
import { computeCategoryPortions, computeTransactionSavings } from '../../transactions/domain/breakdown';
import { computePeriodTransactions } from '../../transactions/domain/queries';

export type MonthSpending = {
  /** `YYYY-MM` */
  month: string;
  /** Todos los del mes, de cualquier tipo. En cero, quizá no se registró nada. */
  transactionCount: number;
  expense: number;
  income: number;
  /** Parte de `income`: el escáner original guardaba cada descuento como ingreso. */
  discountIncome: number;
  /** Tickets: uno dividido cuenta una vez, y un abono a MSI no es una compra. */
  purchases: number;
  /** Parte de `expense`: abonos a compras a meses. */
  installmentPayments: number;
  /** Descuentos de los desgloses. Ya están restados de `expense`. */
  savings: number;
};

/** `byMonth` va en el mismo orden que `months`. */
export type CategorySpending = { id: string; name: string; total: number; byMonth: number[] };
export type StoreSpending = { name: string; total: number; purchases: number };
export type ExcludedCategory = { id: string; name: string; type: CategoryType; total: number };

export type SpendingSummary = {
  months: MonthSpending[];
  categories: CategorySpending[];
  /** Lo que falta para que las categorías sumen el gasto: transferencias
   *  marcadas sin categoría, o un descuento mayor que lo gastado en la suya. */
  uncategorized: { total: number; byMonth: number[] };
  /** De mayor a menor gasto. */
  stores: StoreSpending[];
  withoutStore: { total: number; purchases: number };
  /** Las que se sacaron del balance y tuvieron movimientos: no suman arriba. */
  excluded: ExcludedCategory[];
};

/** "OXXO", "Oxxo" y " oxxo " son la misma tienda. "OXXO Centro" no: juntarlas
 *  sería adivinar. */
export const storeKey = (store: string | null | undefined): string =>
  normalizeForSearch(store).trim().replace(/\s+/g, ' ');

const sum = (values: readonly number[]): number => values.reduce((s, n) => s + n, 0);

const purchaseId = (t: Transaction): string => getSplit(t)?.groupId ?? t.id;

const isInstallment = (t: Transaction): boolean => t.type !== 'income' && !!t.installmentPlanId;

const countPurchases = (expenses: readonly Transaction[]): number =>
  new Set(expenses.filter((t) => !isInstallment(t)).map(purchaseId)).size;

/** Como se escribe más seguido; en empate, la primera que apareció. */
function commonSpelling(expenses: readonly Transaction[]): string {
  const counts = new Map<string, number>();
  for (const t of expenses) {
    const name = (t.store ?? '').trim();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** `months`: claves `YYYY-MM`. Lo que caiga fuera de ellos no cuenta. */
export function computeSpendingSummary(
  transactions: Transaction[],
  categories: Category[],
  months: readonly string[],
): SpendingSummary {
  const excludedIds = new Set(categories.filter((c) => c.excludeFromTotals).map((c) => c.id));
  const discountIds = new Set(
    categories.filter((c) => c.type === 'income' && normalizeForSearch(c.name).trim() === 'descuentos').map((c) => c.id),
  );
  const isExcluded = (id: string | null | undefined): boolean => !!id && excludedIds.has(id);
  /** Los que aportan algo al gasto; uno excluido por completo no es compra. */
  const countedExpenses = (list: Transaction[]) =>
    list.filter((t) => computeCategoryPortions(t).some((p) => !isExcluded(p.categoryId)));

  const byMonth = months.map((month) => {
    const all = computePeriodTransactions(transactions, month);
    return { month, all, expenses: countedExpenses(all) };
  });

  const monthly = byMonth.map(({ month, all, expenses }): MonthSpending => ({
    month,
    transactionCount: all.length,
    expense: computeTotalExpense(all, categories),
    income: computeTotalIncome(all, categories),
    discountIncome: computeTotalIncome(all.filter((t) => t.categoryId && discountIds.has(t.categoryId)), categories),
    purchases: countPurchases(expenses),
    installmentPayments: computeTotalExpense(expenses.filter(isInstallment), categories),
    savings: sum(expenses.map(computeTransactionSavings)),
  }));

  const categoryRows = new Map<string, number[]>();
  byMonth.forEach(({ all }, i) => {
    for (const { id, total } of computeCategoryTotals(all, categories)) {
      const row = categoryRows.get(id) ?? months.map(() => 0);
      row[i] = total;
      categoryRows.set(id, row);
    }
  });
  const uncategorized = monthly.map(({ expense }, i) => {
    const rest = expense - sum([...categoryRows.values()].map((row) => row[i]!));
    return Math.abs(rest) < 0.005 ? 0 : rest;
  });

  const byStore = new Map<string, Transaction[]>();
  for (const t of byMonth.flatMap((m) => m.expenses)) {
    const key = storeKey(t.store);
    const list = byStore.get(key);
    if (list) list.push(t); else byStore.set(key, [t]);
  }
  const storeless = byStore.get('') ?? [];
  byStore.delete('');

  const excluded = new Map<string, number>();
  for (const t of byMonth.flatMap((m) => m.all)) {
    const portions = t.type === 'income' ? [{ categoryId: t.categoryId, amount: t.amount }] : computeCategoryPortions(t);
    for (const { categoryId, amount } of portions) {
      if (categoryId && isExcluded(categoryId)) excluded.set(categoryId, (excluded.get(categoryId) ?? 0) + amount);
    }
  }

  return {
    months: monthly,
    categories: [...categoryRows].map(([id, row]) => ({
      id, name: categories.find((c) => c.id === id)?.name ?? 'Categoría borrada', total: sum(row), byMonth: row,
    })).sort((a, b) => b.total - a.total),
    uncategorized: { total: sum(uncategorized), byMonth: uncategorized },
    stores: [...byStore.values()].map((list) => ({
      name: commonSpelling(list), total: computeTotalExpense(list, categories), purchases: countPurchases(list),
    })).sort((a, b) => b.total - a.total),
    withoutStore: { total: computeTotalExpense(storeless, categories), purchases: countPurchases(storeless) },
    excluded: categories.filter((c) => excluded.has(c.id))
      .map(({ id, name, type }) => ({ id, name, type, total: excluded.get(id)! })),
  };
}
