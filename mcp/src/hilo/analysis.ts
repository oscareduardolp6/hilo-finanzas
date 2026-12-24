/* Analizar los gastos: el resumen ya sumado y, aparte, el detalle. Solo lee.

   Las cuentas las hacen las funciones de la app, así que un mes da lo mismo aquí
   que en Inicio. Claude no suma: recibe totales, y si algo no cupo, se le dice. */

import { filterHistoryTransactions } from '../../../src/features/history/domain/filters';
import { computeTotalExpense, computeTotalIncome } from '../../../src/features/dashboard/domain/totals';
import { computeSpendingSummary, storeKey } from '../../../src/features/insights/domain/spending-summary';
import { computeCategoryPortions, getBreakdown } from '../../../src/features/transactions/domain/breakdown';
import { isPending } from '../../../src/shared/domain/pending';
import { normalizeForSearch } from '../../../src/shared/domain/search';
import { getSplit, isPaidByOther } from '../../../src/shared/domain/split';
import type { Transaction } from '../../../src/shared/domain/types';
import type { Firestore } from '../firestore/client';
import { decodeFields, mapFields } from '../firestore/values';
import { readDataset } from './dataset';
import type { Dataset } from './dataset';
import { SEE_CATALOG, isRealDate, reject, rejectUnknown, required, text } from './input';
import type { ToolArgs } from './input';
import { todayInMexico } from './today';

export type AnalysisDeps = { readonly db: Pick<Firestore, 'get'>; readonly uid: string; readonly now: () => number };

/** Un año completo más el mes en curso. */
export const MAX_MONTHS = 13;
const MAX_STORES = 30;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const cents = (n: number): number => Math.round(n * 100) / 100;

/* --- Periodos ---------------------------------------------------------------- */

const monthIndex = (month: string): number => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthAt = (index: number): string => `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;

function monthsBetween(from: string, to: string): string[] {
  const [first, last] = [monthIndex(from), monthIndex(to)];
  if (last < first) return reject('"desde" no puede ser posterior a "hasta".');
  if (last - first >= MAX_MONTHS) return reject(`El periodo no puede pasar de ${MAX_MONTHS} meses. Divídelo en varias llamadas.`);
  return Array.from({ length: last - first + 1 }, (_, i) => monthAt(first + i));
}

/** Los últimos `count` meses hasta `last`, del más viejo al más nuevo. */
export const monthsBack = (last: string, count: number): string[] => monthsBetween(monthAt(monthIndex(last) - count + 1), last);

function month(args: ToolArgs, field: string): string | null {
  const value = text(args, field);
  return value === null || /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) ? value : reject(`"${field}" debe ser un mes, como 2026-12.`);
}

function day(args: ToolArgs, field: string): string {
  const value = required(args, field);
  return isRealDate(value) && value.startsWith('20') ? value : reject(`"${field}" debe ser una fecha real, como 2026-12-23.`);
}

/** Sin fechas: los 12 meses completos anteriores y el actual. */
export function parsePeriod(args: ToolArgs, today: string): string[] {
  const [from, to] = [month(args, 'desde'), month(args, 'hasta')];
  const current = today.slice(0, 7);
  const last = to ?? (from === null ? current : monthAt(Math.min(monthIndex(from) + MAX_MONTHS - 1, Math.max(monthIndex(current), monthIndex(from)))));
  return monthsBetween(from ?? monthAt(monthIndex(last) - MAX_MONTHS + 1), last);
}

/* --- Leer --------------------------------------------------------------------- */

async function readMonths({ db, uid }: AnalysisDeps, months: readonly string[]) {
  const data = await readDataset(db.get, uid, months.map((m) => `months/${m}`));
  /** Convertir es lo caro: la fecha se mira antes. */
  const transactions = (keep: (date: string) => boolean = () => true): Transaction[] =>
    [...data.extra.values()].flatMap((doc) =>
      Object.values(mapFields(doc?.['transactions']))
        .map(mapFields)
        .filter((raw) => keep(String(raw['date']?.['stringValue'] ?? '')))
        .map((raw) => decodeFields(raw) as unknown as Transaction));
  return { data, transactions };
}

/* --- Resumen ------------------------------------------------------------------- */

export async function summarize(deps: AnalysisDeps, args: ToolArgs) {
  rejectUnknown(args, ['desde', 'hasta']);
  const today = todayInMexico(deps.now());
  const months = parsePeriod(args, today);
  const { data, transactions } = await readMonths(deps, months);
  const s = computeSpendingSummary(transactions(), [...data.categories], months);
  const total = (field: 'expense' | 'income' | 'savings') => cents(s.months.reduce((sum, m) => sum + m[field], 0));
  /** Solo los meses con algo, para no llenar la respuesta de ceros. */
  const perMonth = (row: readonly number[]) =>
    Object.fromEntries(row.flatMap((n, i) => (cents(n) === 0 ? [] : [[months[i]!, cents(n)]])));
  const otherStores = s.stores.slice(MAX_STORES);
  const current = today.slice(0, 7);

  return {
    periodo: { desde: months[0], hasta: months[months.length - 1] },
    mes_en_curso_incompleto: months.includes(current) ? current : undefined,
    meses_sin_movimientos: s.months.filter((m) => m.transactionCount === 0).map((m) => m.month),
    total: { gasto: total('expense'), ingreso: total('income'), ahorro_en_descuentos: total('savings') },
    meses: s.months.filter((m) => m.transactionCount > 0).map((m) => ({
      mes: m.month,
      gasto: cents(m.expense),
      ingreso: cents(m.income),
      ingreso_que_son_descuentos: cents(m.discountIncome) || undefined,
      compras: m.purchases,
      gasto_en_abonos_msi: cents(m.installmentPayments) || undefined,
      ahorro_en_descuentos: cents(m.savings) || undefined,
    })),
    gasto_por_categoria: s.categories.map((c) => ({ id: c.id, nombre: c.name, total: cents(c.total), por_mes: perMonth(c.byMonth) })),
    gasto_sin_categoria_o_ajustes: Object.keys(perMonth(s.uncategorized.byMonth)).length === 0 ? undefined
      : { total: cents(s.uncategorized.total), por_mes: perMonth(s.uncategorized.byMonth) },
    gasto_por_tienda: s.stores.slice(0, MAX_STORES).map((x) => ({ nombre: x.name, total: cents(x.total), compras: x.purchases })),
    otras_tiendas: otherStores.length === 0 ? undefined
      : { cuantas: otherStores.length, total: cents(otherStores.reduce((sum, x) => sum + x.total, 0)) },
    gasto_sin_tienda: cents(s.withoutStore.total),
    categorias_excluidas_de_los_totales: s.excluded.map((c) => ({
      id: c.id, nombre: c.name, tipo: c.type === 'income' ? 'ingreso' : 'gasto', total: cents(c.total),
    })),
  };
}

/* --- Detalle -------------------------------------------------------------------- */

const isExpense = (t: Transaction): boolean => t.type === 'expense' || (t.type === 'transfer' && !!t.taggedAsExpense);

const TYPES: Readonly<Record<string, (t: Transaction) => boolean>> = {
  gasto: isExpense,
  ingreso: (t) => t.type === 'income',
  transferencia: (t) => t.type === 'transfer',
};
const ORDERS = ['recientes', 'monto'];
const FIELDS = ['desde', 'hasta', 'tipo', 'categoria_id', 'cuenta_id', 'tienda', 'texto', 'orden', 'limite'];

function parseLimit(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_LIMIT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_LIMIT) return reject(`"limite" debe ser un entero de 1 a ${MAX_LIMIT}.`);
  return value;
}

function option(args: ToolArgs, field: string, options: readonly string[]): string | null {
  const value = text(args, field);
  return value === null || options.includes(value) ? value : reject(`"${field}" debe ser uno de: ${options.join(', ')}.`);
}

/** Cuánto de un movimiento cuenta en una categoría: un ticket desglosado puede
 *  repartirse entre varias. */
const amountIn = (t: Transaction, categoryId: string): number =>
  t.type === 'income'
    ? (t.categoryId === categoryId ? t.amount : 0)
    : computeCategoryPortions(t).reduce((s, p) => (p.categoryId === categoryId ? s + p.amount : s), 0);

/** El nombre de quien pagó (`paidBy`) no sale de aquí: solo que fue otra persona. */
function describe(t: Transaction, data: Dataset, categoryId: string | null) {
  const account = (id: string) => data.accounts.find((a) => a.id === id)?.name;
  const category = (id: string | null | undefined) => (id ? data.categories.find((c) => c.id === id)?.name ?? 'Categoría borrada' : undefined);
  const planId = t.type === 'income' ? null : t.installmentPlanId;
  const breakdown = getBreakdown(t);
  const inCategory = categoryId === null ? undefined : cents(amountIn(t, categoryId));
  return {
    fecha: t.date,
    tipo: t.type === 'expense' ? 'gasto' : t.type === 'income' ? 'ingreso' : 'transferencia',
    cuenta_como_gasto: t.type === 'transfer' ? !!t.taggedAsExpense : undefined,
    por_transferir: isPending(t) || undefined,
    monto: cents(t.amount),
    monto_en_esta_categoria: inCategory === cents(t.amount) ? undefined : inCategory,
    categoria: category(t.categoryId),
    tienda: t.store || undefined,
    descripcion: t.description || undefined,
    ...(t.type === 'transfer'
      ? { cuenta_origen: account(t.fromAccountId), cuenta_destino: account(t.toAccountId) }
      : { cuenta: account(t.accountId) }),
    pago_otra_persona: isPaidByOther(t) || undefined,
    abono_a_plan_msi: planId ? data.plans.find((p) => p.id === planId)?.description ?? 'Plan borrado' : undefined,
    // Los pagos de un mismo ticket comparten este valor.
    ticket_dividido: getSplit(t)?.groupId,
    producto: t.type !== 'income' && (t.brand || t.size || t.quantity)
      ? { marca: t.brand || undefined, tamano: t.size || undefined, cantidad: t.quantity || undefined } : undefined,
    conceptos: breakdown?.items.length ? breakdown.items.map((i) => ({
      descripcion: i.description, monto: cents(i.amount), cantidad: i.quantity ?? undefined, precio_unitario: i.unitPrice ?? undefined,
      marca: i.brand || undefined, tamano: i.size || undefined, categoria: i.categoryId ? category(i.categoryId) : undefined,
    })) : undefined,
    descuentos: breakdown?.discounts.length ? breakdown.discounts.map((d) => ({ nombre: d.label, monto: cents(d.amount) })) : undefined,
  };
}

export async function search(deps: AnalysisDeps, args: ToolArgs) {
  rejectUnknown(args, FIELDS);
  const [from, to] = [day(args, 'desde'), day(args, 'hasta')];
  if (from > to) reject('"desde" no puede ser posterior a "hasta".');
  const months = monthsBetween(from.slice(0, 7), to.slice(0, 7));
  const type = option(args, 'tipo', Object.keys(TYPES));
  const byAmount = option(args, 'orden', ORDERS) === 'monto';
  const limit = parseLimit(args['limite']);
  const [categoryId, accountId] = [text(args, 'categoria_id'), text(args, 'cuenta_id')];
  const store = storeKey(text(args, 'tienda'));
  const q = normalizeForSearch(text(args, 'texto'));

  const { data, transactions } = await readMonths(deps, months);
  if (accountId !== null && !data.accounts.some((a) => a.id === accountId)) reject(`La cuenta no existe. ${SEE_CATALOG}`);
  const category = data.categories.find((c) => c.id === categoryId);

  const found = filterHistoryTransactions({
    transactions: transactions((date) => date >= from && date <= to), installmentPlans: [...data.plans],
    showAllTime: true, searching: q !== '', q, monthCursor: new Date(0),
    filterType: 'all', filterCategory: 'all', filterStore: 'all', filterAccount: accountId ?? 'all',
  }).filter((t) => (type === null || TYPES[type]!(t))
    && (!store || storeKey(t.store).includes(store))
    // Por lo que aporta, y no con el filtro del Historial: así el total es el del resumen.
    && (categoryId === null || amountIn(t, categoryId) !== 0));
  // Una categoría borrada puede tener movimientos; un id inventado, no.
  if (categoryId !== null && !category && found.length === 0) reject(`La categoría no existe. ${SEE_CATALOG}`);

  const weight = (t: Transaction): number => (categoryId === null ? t.amount : amountIn(t, categoryId));
  const recent = (a: Transaction, b: Transaction) => b.date.localeCompare(a.date) || (b.createdAt ?? 0) - (a.createdAt ?? 0);
  found.sort((a, b) => (byAmount ? weight(b) - weight(a) : 0) || recent(a, b));

  const categories = [...data.categories];
  const inCategory = (list: Transaction[]) => list.reduce((s, t) => s + weight(t), 0);
  const [expense, income] = categoryId === null
    ? [computeTotalExpense(found, categories), computeTotalIncome(found, categories)]
    : [inCategory(found.filter(isExpense)), inCategory(found.filter((t) => t.type === 'income'))];
  const shown = found.slice(0, limit);
  return {
    encontrados: found.length,
    mostrados: shown.length,
    fuera_por_el_limite: found.length - shown.length,
    // De todos los encontrados, no solo de los mostrados.
    total_gasto: cents(expense),
    total_ingreso: cents(income),
    no_sumado_por_categoria_excluida: categoryId !== null ? undefined
      : cents(computeTotalExpense(found) + computeTotalIncome(found) - expense - income) || undefined,
    categoria_excluida_de_los_totales: category?.excludeFromTotals || undefined,
    movimientos: shown.map((t) => describe(t, data, categoryId)),
  };
}
