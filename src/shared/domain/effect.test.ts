/* `efecto()` alimenta los saldos guardados; lo que manda en pantalla son
   `computeAccountBalance` y `computePlanProgress`. Si alguna vez dejan de
   coincidir, el saldo cambiaría solo al terminar de cargar el historial. */

import { describe, expect, it } from 'vitest';
import { computeAccountBalance, computeBalances } from '../../features/accounts/domain/balance';
import { computePlanProgress } from '../../features/installments/domain/progress';
import { addEffects, sameEffect, subtractEffects, sumEffects, transactionEffect } from './effect';
import type { InstallmentPlan, Transaction } from './types';

const tx = (id: string, fields: object) => ({ id, date: '2026-12-01', description: '', createdAt: 1, ...fields }) as Transaction;

const casos: Record<string, Transaction> = {
  ingreso: tx('1', { type: 'income', accountId: 'a', amount: 100.1 }),
  gasto: tx('2', { type: 'expense', accountId: 'a', amount: 0.2 }),
  transferencia: tx('3', { type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amount: 50.05 }),
  'transferencia marcada como gasto': tx('4', { type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amount: 10, taggedAsExpense: true }),
  'transferencia a sí misma': tx('5', { type: 'transfer', fromAccountId: 'a', toAccountId: 'a', amount: 33 }),
  'abono MSI con transferencia': tx('6', { type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amount: 200, installmentPlanId: 'tv' }),
  'abono MSI con gasto': tx('7', { type: 'expense', accountId: 'b', amount: 99.99, installmentPlanId: 'tv' }),
  'un ingreso con plan no abona': tx('8', { type: 'income', accountId: 'b', amount: 5, installmentPlanId: 'tv' }),
  'pagado por otra persona': tx('9', { type: 'expense', accountId: '', paidBy: 'Ana', amount: 70 }),
  'pagado por otra persona, con cuenta (dato viejo)': tx('10', { type: 'expense', accountId: 'a', paidBy: 'Ana', amount: 70 }),
  'pierna de ticket dividido': tx('11', { type: 'expense', accountId: 'b', amount: 12.34, split: { groupId: 'g', role: 'extra' } }),
  'transferencia pendiente': tx('13', { type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amount: 200, taggedAsExpense: true, pending: true }),
  'transferencia consolidada': tx('14', { type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amount: 20, taggedAsExpense: true, pending: false }),
  'abono MSI pendiente': tx('15', { type: 'transfer', fromAccountId: 'a', toAccountId: 'b', amount: 75, taggedAsExpense: true, installmentPlanId: 'tv', pending: true }),
  'gasto sin cuenta (dato viejo)': tx('12', { type: 'expense', amount: 8 }),
};

const cuentas = [{ id: 'a', initialBalance: 0 }, { id: 'b', initialBalance: 0 }];
const planes = [{ id: 'tv', totalAmount: 1000, installmentsCount: 3 }] as InstallmentPlan[];

function coincide(transactions: Transaction[]) {
  const effect = sumEffects(transactions);
  for (const c of cuentas) expect((effect.accounts[c.id] ?? 0) / 100).toBeCloseTo(computeAccountBalance(c, transactions), 6);
  expect((effect.plans['tv'] ?? 0) / 100).toBeCloseTo(computePlanProgress(planes, transactions)['tv']!.paid, 6);
}

describe('efecto de un movimiento', () => {
  it.each(Object.entries(casos))('%s: coincide con las pantallas', (_nombre, t) => coincide([t]));

  it('todos juntos, repetidos miles de veces, siguen exactos al centavo', () => {
    coincide(Object.values(casos));
    const muchos = Array.from({ length: 3000 }, () => casos['gasto']!);
    expect(sumEffects(muchos).accounts['a']).toBe(-60000);
  });

  it('pendiente no mueve cuentas pero sí abona al plan', () => {
    expect(transactionEffect(casos['transferencia pendiente']!)).toEqual({ accounts: {}, plans: {} });
    expect(transactionEffect(casos['abono MSI pendiente']!)).toEqual({ accounts: {}, plans: { tv: 7500 } });
    expect(transactionEffect(casos['transferencia consolidada']!).accounts).toEqual({ a: -2000, b: 2000 });
  });

  it('editar es quitar lo anterior y poner lo nuevo', () => {
    const [antes, despues] = [transactionEffect(casos['gasto']!), transactionEffect(casos['abono MSI con gasto']!)];
    const total = sumEffects(Object.values(casos));
    const cambio = subtractEffects(despues, antes);
    expect(sameEffect(subtractEffects(addEffects(total, cambio), cambio), total)).toBe(true);
  });
});

describe('saldos con historial a medias', () => {
  it('lo cargado más lo que falta da lo mismo que tenerlo todo', () => {
    const todos = Object.values(casos);
    const cargados = todos.slice(4);
    const falta = subtractEffects(sumEffects(todos), sumEffects(cargados));
    const completo = computeBalances(cuentas, todos);
    const parcial = computeBalances(cuentas, cargados, falta);
    for (const c of cuentas) expect(parcial[c.id]).toBeCloseTo(completo[c.id]!, 6);
    expect(computePlanProgress(planes, cargados, falta)['tv']!.paid).toBeCloseTo(computePlanProgress(planes, todos)['tv']!.paid, 6);
  });
});
