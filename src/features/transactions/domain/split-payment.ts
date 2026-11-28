/* Pago dividido de un ticket: una parte con vales, otra con la tarjeta, otra la
   pagó alguien más.

   Se guarda como varios movimientos normales ("piernas") ligados por un
   `split.groupId`. La **principal** es el formulario de siempre y absorbe el
   resto (`total − Σ pagos extra`, los descuentos y el "Sin especificar"); las
   **extra** son gastos. Cada pierna lleva SU parte del desglose, así que saldos,
   totales por categoría, historial y búsqueda no necesitan saber nada de esto.

   Todo se calcula en centavos enteros: aquí se parten montos y tienen que
   cuadrar al centavo. Puro, sin `Deps`. */

import { getSplit, isPaidByOther } from '../../../shared/domain/split';
import type {
  ExpenseTransaction, Transaction, TransactionBreakdown, TransactionType,
} from '../../../shared/domain/types';
import { breakdownToDraft, draftToBreakdown, getBreakdown } from './breakdown';
import type { BreakdownDraft, BreakdownItemDraft } from './breakdown';
import type { PaymentDraft, PaymentItemRef, TransactionFormDraft } from './form';
import { toTransaction } from './to-transaction';
import type { NewTransaction } from './to-transaction';

const toCents = (v: string | number | null | undefined): number =>
  Math.round((parseFloat(String(v ?? '')) || 0) * 100);

const fromCents = (cents: number): number => cents / 100;

/* --- Repartir productos --- */

export type Candidate = { itemId: string; cents: number };

/* Arriba de $20,000 la tabla de la suma de subconjuntos deja de ser barata y se
   cae a un reparto voraz, que cuadra igual (partiendo un producto). */
const MAX_EXACT_TARGET = 2_000_000;

/** La mayor suma de productos completos que no pasa del objetivo: índices usados. */
function bestSubset(target: number, items: Candidate[]): Set<number> {
  // `reachedBy[s]`: índice del producto con el que se alcanzó la suma `s`.
  const reachedBy = new Int32Array(target + 1).fill(-1);
  reachedBy[0] = items.length;
  items.forEach((item, i) => {
    // De arriba hacia abajo: cada producto se usa una sola vez.
    for (let s = target; s >= item.cents; s--) {
      if (reachedBy[s] === -1 && reachedBy[s - item.cents] !== -1) reachedBy[s] = i;
    }
  });
  let s = target;
  while (reachedBy[s] === -1) s--;
  const used = new Set<number>();
  while (s > 0) {
    const i = reachedBy[s]!;
    used.add(i);
    s -= items[i]!.cents;
  }
  return used;
}

function greedySubset(target: number, items: Candidate[]): Set<number> {
  const used = new Set<number>();
  let rest = target;
  items.map((_, i) => i)
    .sort((a, b) => items[b]!.cents - items[a]!.cents)
    .forEach(i => {
      if (items[i]!.cents <= rest) { used.add(i); rest -= items[i]!.cents; }
    });
  return used;
}

/** Qué productos cubren el objetivo. Productos completos mientras se pueda; si
 *  ninguna combinación da exacto, se parte el producto más chico que alcance a
 *  cubrir el faltante. Si los productos no alcanzan, se toman todos. */
export function autoAllocate(targetCents: number, candidates: Candidate[]): Candidate[] {
  const items = candidates.filter(c => c.cents > 0);
  if (targetCents <= 0) return [];
  if (items.reduce((s, c) => s + c.cents, 0) <= targetCents) return items;

  const used = targetCents <= MAX_EXACT_TARGET ? bestSubset(targetCents, items) : greedySubset(targetCents, items);
  const chosen = items.filter((_, i) => used.has(i));
  const gap = targetCents - chosen.reduce((s, c) => s + c.cents, 0);
  if (gap === 0) return chosen;

  // Como la combinación es maximal, ningún producto sin usar cabe en el hueco:
  // todos los restantes son mayores, y hay al menos uno.
  const toSplit = items
    .filter((c, i) => !used.has(i) && c.cents > gap)
    .sort((a, b) => a.cents - b.cents)[0];
  return toSplit ? [...chosen, { itemId: toSplit.itemId, cents: gap }] : chosen;
}

/* --- Asignaciones --- */

function itemCentsById(breakdown: BreakdownDraft | null | undefined): Map<string, number> {
  return new Map((breakdown?.items ?? []).map(i => [i.id, toCents(i.amount)]));
}

/** Cuántos centavos de un concepto cubre una asignación (0 si ya no existe). */
function refCents(ref: PaymentItemRef, items: Map<string, number>): number {
  const full = items.get(ref.itemId);
  if (full === undefined) return 0;
  return ref.amount === null ? full : toCents(ref.amount);
}

/** Cuánto de cada concepto se llevan los pagos extra. */
function takenByItem(payments: PaymentDraft[], items: Map<string, number>): Map<string, number> {
  const taken = new Map<string, number>();
  for (const p of payments) {
    for (const ref of p.items) taken.set(ref.itemId, (taken.get(ref.itemId) ?? 0) + refCents(ref, items));
  }
  return taken;
}

/** Reparte los productos de un pago, respetando lo asignado a los otros. */
export function allocatePayment(form: TransactionFormDraft, paymentId: string): TransactionFormDraft {
  const payments = form.payments;
  const payment = payments?.find(p => p.id === paymentId);
  if (!payments || !payment || !form.breakdown) return form;

  const items = itemCentsById(form.breakdown);
  const taken = takenByItem(payments.filter(p => p.id !== paymentId), items);
  const candidates = form.breakdown.items.map(i => ({
    itemId: i.id,
    cents: (items.get(i.id) ?? 0) - (taken.get(i.id) ?? 0),
  }));
  const refs: PaymentItemRef[] = autoAllocate(toCents(payment.amount), candidates).map(c => ({
    itemId: c.itemId,
    amount: c.cents === items.get(c.itemId) ? null : fromCents(c.cents),
  }));
  return { ...form, payments: payments.map(p => (p.id === paymentId ? { ...p, items: refs } : p)) };
}

/** Asignación manual de un concepto completo. `null` = el pago principal. */
export function assignItem(payments: PaymentDraft[], itemId: string, paymentId: string | null): PaymentDraft[] {
  return payments.map(p => {
    const rest = p.items.filter(r => r.itemId !== itemId);
    return { ...p, items: p.id === paymentId ? [...rest, { itemId, amount: null }] : rest };
  });
}

/** Suelta las asignaciones de conceptos que ya no existen (todas, sin desglose). */
export function prunePayments(
  payments: PaymentDraft[] | null | undefined,
  breakdown: BreakdownDraft | null,
): PaymentDraft[] | null {
  if (!payments) return null;
  const ids = new Set((breakdown?.items ?? []).map(i => i.id));
  return payments.map(p => ({ ...p, items: p.items.filter(r => ids.has(r.itemId)) }));
}

export type ItemShare = {
  /** `null` = el pago principal. */
  paymentId: string | null;
  amount: number;
};

/** Quién paga cuánto de un concepto: los pagos extra y, si sobra, el principal. */
export function computeItemShares(item: BreakdownItemDraft, payments: PaymentDraft[]): ItemShare[] {
  const items = new Map([[item.id, toCents(item.amount)]]);
  const shares: ItemShare[] = [];
  let rest = toCents(item.amount);
  for (const p of payments) {
    const ref = p.items.find(r => r.itemId === item.id);
    if (!ref) continue;
    const cents = refCents(ref, items);
    shares.push({ paymentId: p.id, amount: fromCents(cents) });
    rest -= cents;
  }
  if (rest > 0 || shares.length === 0) shares.push({ paymentId: null, amount: fromCents(rest) });
  return shares;
}

/* --- Resumen y validación --- */

export type PaymentSummary = {
  id: string;
  amount: number;
  assigned: number;
  unassigned: number;
  /** Tiene monto y se sabe quién paga. */
  isComplete: boolean;
  /** Los conceptos asignados pasan del monto del pago. */
  isOverAssigned: boolean;
};

export type SplitSummary = {
  /** Lo que le queda al pago principal. */
  mainAmount: number;
  payments: PaymentSummary[];
  /** Algún concepto tiene asignado más de lo que cuesta. */
  hasOverAssignedItem: boolean;
  /** Lo que los extras dejan sin asignar sale del "Sin especificar" del pago
   *  principal; si no alcanza, no se puede guardar. */
  isMainOverflow: boolean;
  isValid: boolean;
};

export function computeSplitSummary(
  amount: number,
  breakdown: BreakdownDraft | null | undefined,
  payments: PaymentDraft[],
): SplitSummary {
  const items = itemCentsById(breakdown);
  const perPayment: PaymentSummary[] = payments.map(p => {
    const cents = toCents(p.amount);
    const assigned = p.items.reduce((s, r) => s + refCents(r, items), 0);
    const hasPayer = p.kind === 'person' ? !!p.payerName.trim() : !!p.accountId;
    return {
      id: p.id,
      amount: fromCents(cents),
      assigned: fromCents(assigned),
      unassigned: fromCents(cents - assigned),
      isComplete: cents > 0 && hasPayer,
      isOverAssigned: assigned > cents,
    };
  });
  const extraCents = payments.reduce((s, p) => s + toCents(p.amount), 0);
  const mainCents = toCents(amount) - extraCents;
  const taken = takenByItem(payments, items);
  const hasOverAssignedItem = [...taken].some(([id, cents]) => cents > (items.get(id) ?? 0));

  let isMainOverflow = false;
  if (breakdown && payments.length > 0) {
    const itemsCents = [...items.values()].reduce((s, c) => s + c, 0);
    const takenCents = [...taken.values()].reduce((s, c) => s + c, 0);
    const discountCents = breakdown.discounts.reduce((s, d) => s + toCents(d.amount), 0);
    isMainOverflow = mainCents - (itemsCents - takenCents) + discountCents < 0;
  }

  const isValid = payments.length === 0 || (
    mainCents > 0 &&
    perPayment.every(p => p.isComplete && !p.isOverAssigned) &&
    !hasOverAssignedItem &&
    !isMainOverflow
  );
  return { mainAmount: fromCents(mainCents), payments: perPayment, hasOverAssignedItem, isMainOverflow, isValid };
}

/* --- Borrador ↔ piernas --- */

/** El pago dividido aplica donde aplica el desglose: gasto suelto o
 *  transferencia marcada como gasto, nunca un abono de MSI. */
export function isSplitDraft(formType: TransactionType, draft: TransactionFormDraft): boolean {
  if (!draft.payments?.length || draft.installmentPlanId) return false;
  return formType === 'expense' || (formType === 'transfer' && !!draft.taggedAsExpense);
}

/** Los pagos extra ya guardados que desaparecerían al guardar este borrador:
 *  se quitaron, se apagó la división, o el movimiento dejó de admitirla (MSI,
 *  transferencia sin marcar como gasto). La hoja avisa antes y el caso de uso
 *  los borra. */
export function findRemovedExtras(
  extras: ExpenseTransaction[],
  formType: TransactionType,
  draft: TransactionFormDraft,
): ExpenseTransaction[] {
  const kept = new Set(isSplitDraft(formType, draft) ? draft.payments!.map(p => p.id) : []);
  return extras.filter(leg => !kept.has(leg.id));
}

export type ExplodedSplit = {
  main: NewTransaction;
  extras: (NewTransaction & { id: string })[];
};

/** Borrador dividido → sus piernas, todavía sin `split` (lo pone el caso de
 *  uso, que es quien genera el `groupId`). */
export function explodeSplit(formType: TransactionType, draft: TransactionFormDraft, today: string): ExplodedSplit {
  const payments = draft.payments ?? [];
  const breakdown = draft.breakdown ?? null;
  const items = itemCentsById(breakdown);
  const taken = takenByItem(payments, items);

  let mainBreakdown = breakdown;
  if (breakdown && breakdown.items.length > 0) {
    const mainItems = breakdown.items.flatMap(i => {
      const t = taken.get(i.id) ?? 0;
      if (!t) return [i];
      const rest = (items.get(i.id) ?? 0) - t;
      return rest > 0 ? [{ ...i, amount: String(fromCents(rest)) }] : [];
    });
    mainBreakdown = mainItems.length || breakdown.discounts.length ? { ...breakdown, items: mainItems } : null;
  }

  const extraCents = payments.reduce((s, p) => s + toCents(p.amount), 0);
  const main = toTransaction(formType, {
    ...draft,
    amount: String(fromCents(toCents(draft.amount) - extraCents)),
    breakdown: mainBreakdown,
  }, today);
  const position = new Map((breakdown?.items ?? []).map((i, n) => [i.id, n]));
  const ordered = (b: TransactionBreakdown | null): TransactionBreakdown | null =>
    b && { ...b, items: b.items.map(i => ({ ...i, order: position.get(i.id)! })) };
  if (main.type !== 'income' && main.breakdown) main.breakdown = ordered(main.breakdown);
  // `main` ya trae tienda y categoría normalizadas; las extra las copian.
  const store = main.type === 'income' ? null : main.store ?? null;

  const extras = payments.map(p => {
    const lines = (breakdown?.items ?? []).flatMap(i => {
      const ref = p.items.find(r => r.itemId === i.id);
      const cents = ref ? refCents(ref, items) : 0;
      return cents > 0 ? [{ ...i, amount: String(fromCents(cents)) }] : [];
    });
    const leg: Omit<ExpenseTransaction, 'createdAt' | 'updatedAt'> = {
      id: p.id,
      type: 'expense',
      date: main.date,
      description: main.description,
      amount: fromCents(toCents(p.amount)),
      accountId: p.kind === 'account' ? p.accountId ?? '' : '',
      paidBy: p.kind === 'person' ? p.payerName.trim() : null,
      categoryId: draft.categoryId ?? '',
      store,
      installmentPlanId: null,
      size: null,
      brand: null,
      quantity: null,
      breakdown: lines.length ? ordered(draftToBreakdown({ items: lines, discounts: [] })) : null,
    };
    return leg;
  });

  return { main, extras };
}

export type SplitGroup = {
  groupId: string;
  main: Transaction;
  extras: ExpenseTransaction[];
};

/** El grupo completo al que pertenece un movimiento. `null` si no está dividido
 *  o si no hay una pierna principal que admita pagos extra (una versión vieja de
 *  la app pudo borrarla o cambiarla): entonces cada pierna es un movimiento
 *  suelto. */
export function findSplitGroup(transactions: Transaction[], txn: Transaction): SplitGroup | null {
  const split = getSplit(txn);
  if (!split) return null;
  const legs = transactions.filter(t => getSplit(t)?.groupId === split.groupId);
  const main = legs.find(t => getSplit(t)?.role === 'main');
  if (!main || main.type === 'income' || main.installmentPlanId) return null;
  if (main.type === 'transfer' && !main.taggedAsExpense) return null;
  if (isPaidByOther(main)) return null;
  const extras = legs.filter(
    (t): t is ExpenseTransaction => t.type === 'expense' && getSplit(t)?.role === 'extra',
  );
  return { groupId: split.groupId, main, extras };
}

/** Piernas guardadas → el borrador del ticket completo. */
export function implodeSplit({ main, extras }: SplitGroup): TransactionFormDraft {
  const legs: Transaction[] = [main, ...extras];
  const breakdowns = legs.map(getBreakdown).filter((b): b is TransactionBreakdown => b !== null);

  // Los renglones de un concepto partido comparten id: se vuelven a sumar.
  const merged = new Map<string, TransactionBreakdown['items'][number]>();
  for (const b of breakdowns) {
    for (const item of b.items) {
      const prev = merged.get(item.id);
      merged.set(item.id, prev
        ? { ...prev, amount: fromCents(toCents(prev.amount) + toCents(item.amount)) }
        : item);
    }
  }
  // Cada pierna solo tiene sus conceptos: el orden del ticket sale de `order`.
  const items = [...merged.values()].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0);
  const breakdown = breakdowns.length
    ? breakdownToDraft({ items, discounts: breakdowns.flatMap(b => b.discounts) })
    : null;

  const payments: PaymentDraft[] = extras.map(leg => ({
    id: leg.id,
    kind: isPaidByOther(leg) ? 'person' : 'account',
    accountId: leg.accountId || null,
    payerName: leg.paidBy ?? '',
    amount: String(leg.amount),
    items: (getBreakdown(leg)?.items ?? []).map(i => ({
      itemId: i.id,
      amount: toCents(i.amount) === toCents(merged.get(i.id)?.amount) ? null : i.amount,
    })),
  }));

  const { breakdown: _saved, ...rest } = main as Transaction & { breakdown?: TransactionBreakdown | null };
  return {
    ...rest,
    amount: String(fromCents(legs.reduce((s, t) => s + toCents(t.amount), 0))),
    breakdown,
    payments: payments.length ? payments : null,
  };
}
