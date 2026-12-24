/* Cuánto mueve un movimiento cada cuenta y cada plan MSI, en CENTAVOS enteros.

   Es lo que alimenta el read model `balances` de Firestore. Debe coincidir
   siempre con `computeAccountBalance` y `computePlanProgress`, que son los que
   mandan en pantalla — `effect.test.ts` compara los tres. Va en centavos para
   que miles de sumas y restas no acumulen error de redondeo. */

import { isPending } from './pending';
import type { Transaction } from './types';

export type Cents = Record<string, number>;

export type Effect = {
  readonly accounts: Cents;
  readonly plans: Cents;
};

export const NO_EFFECT: Effect = { accounts: {}, plans: {} };

const toCents = (amount: unknown): number => Math.round((Number(amount) || 0) * 100);

const bump = (cents: Cents, id: string | null | undefined, delta: number): void => {
  // Sin cuenta (`paidBy`: lo pagó otra persona) no hay saldo que mover.
  if (!id || delta === 0) return;
  cents[id] = (cents[id] ?? 0) + delta;
};

const addInto = (target: Effect, t: Transaction): void => {
  const amount = toCents(t.amount);
  if (t.type === 'income') bump(target.accounts, t.accountId, amount);
  else if (t.type === 'expense') bump(target.accounts, t.accountId, -amount);
  else if (t.type === 'transfer' && !isPending(t)) {
    bump(target.accounts, t.fromAccountId, -amount);
    bump(target.accounts, t.toAccountId, amount);
  }
  if (t.type === 'expense' || t.type === 'transfer') bump(target.plans, t.installmentPlanId, amount);
};

/** `efecto(movimiento)`: lo que cambia al agregarlo. Quitarlo es restarlo. */
export function transactionEffect(t: Transaction): Effect {
  return sumEffects([t]);
}

export function sumEffects(transactions: readonly Transaction[]): Effect {
  const total: Effect = { accounts: {}, plans: {} };
  for (const t of transactions) addInto(total, t);
  return total;
}

const combine = (a: Cents, b: Cents, sign: 1 | -1): Cents => {
  const out: Cents = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const value = (a[id] ?? 0) + sign * (b[id] ?? 0);
    if (value !== 0) out[id] = value;
  }
  return out;
};

export const addEffects = (a: Effect, b: Effect): Effect => ({
  accounts: combine(a.accounts, b.accounts, 1),
  plans: combine(a.plans, b.plans, 1),
});

export const subtractEffects = (a: Effect, b: Effect): Effect => ({
  accounts: combine(a.accounts, b.accounts, -1),
  plans: combine(a.plans, b.plans, -1),
});

/** Un id ausente y uno en cero son lo mismo. */
export const sameEffect = (a: Effect, b: Effect): boolean => {
  const diff = subtractEffects(a, b);
  return Object.keys(diff.accounts).length === 0 && Object.keys(diff.plans).length === 0;
};
