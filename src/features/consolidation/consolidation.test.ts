/* El caso que motivó la feature: varias compras con la tarjeta durante el día y
   una sola transferencia en la noche. */

import { describe, expect, it } from 'vitest';
import { createDeps } from '../../app/dependencies';
import { runRIO } from '../../app/run';
import type { Transaction } from '../../shared/domain/types';
import { computeBalances } from '../accounts/domain/balance';
import { computeCategoryTotals, computeTotalExpense } from '../dashboard/domain/totals';
import { consolidate } from './application/consolidate';
import { computePendingRoutes, sumAmounts } from './domain/routes';

const AHORA = 1_700_000_000_000;
const deps = createDeps({ clock: () => AHORA });

const cuentas = [{ id: 'apartado', initialBalance: 1000 }, { id: 'mp', initialBalance: 0 }, { id: 'efectivo', initialBalance: 50 }];
const categorias = [{ id: 'cine', name: 'Cine', icon: 'Film', color: '#000', type: 'expense' as const }];

const compra = (id: string, amount: number, extra: object = {}) => ({
  id, type: 'transfer', date: '2026-12-24', amount, description: id, fromAccountId: 'apartado', toAccountId: 'mp',
  taggedAsExpense: true, categoryId: 'cine', pending: true, createdAt: 1, updatedAt: 1, ...extra,
}) as Transaction;

const dia = [compra('palomitas', 200), compra('agua', 20, { createdAt: 2 }), compra('dulces', 20, { createdAt: 3 })];

describe('un día en el cine', () => {
  it('cuenta como gasto sin mover saldos, y dice cuánto transferir', () => {
    expect(computeTotalExpense(dia, categorias)).toBe(240);
    expect(computeCategoryTotals(dia, categorias).map((c) => c.total)).toEqual([240]);
    expect(computeBalances(cuentas, dia)).toEqual({ apartado: 1000, mp: 0, efectivo: 50 });
    expect(computePendingRoutes(dia)).toMatchObject([{ fromAccountId: 'apartado', toAccountId: 'mp', total: 240 }]);
  });

  it('consolidar mueve los saldos y deja igual el gasto, la fecha y la cantidad de movimientos', () => {
    const { transactions, toast } = runRIO(consolidate(dia, dia.map((t) => t.id)), deps);

    expect(toast).toBe('3 movimientos consolidados');
    expect(transactions).toEqual(dia.map((t) => ({ ...t, pending: false, updatedAt: AHORA })));
    expect(computeBalances(cuentas, transactions)).toEqual({ apartado: 760, mp: 240, efectivo: 50 });
    expect(computeTotalExpense(transactions, categorias)).toBe(240);
    expect(computePendingRoutes(transactions)).toEqual([]);
  });

  it('se puede consolidar solo una parte', () => {
    const { transactions, toast } = runRIO(consolidate(dia, ['agua']), deps);

    expect(toast).toBe('Movimiento consolidado');
    expect(computePendingRoutes(transactions)[0]!.total).toBe(220);
    expect(transactions[0]).toBe(dia[0]);
  });

  it('repetirlo, o pasarle lo que no está pendiente, no cambia nada', () => {
    const hechas = runRIO(consolidate(dia, ['agua']), deps).transactions;
    const otra = { id: 'g', type: 'expense', date: '2026-12-24', amount: 5, description: '', accountId: 'mp', categoryId: 'cine' } as Transaction;
    const lista = [...hechas, otra];

    expect(runRIO(consolidate(lista, ['agua', 'g', 'no-existe']), deps)).toEqual({ transactions: lista, toast: null });
  });
});

describe('rutas', () => {
  it('separa por origen y destino, de cualquier mes, del más reciente al más viejo', () => {
    const rutas = computePendingRoutes([
      compra('vieja', 10, { date: '2026-10-01' }),
      compra('nueva', 1),
      compra('otra', 5, { fromAccountId: 'efectivo' }),
      compra('regreso', 7, { fromAccountId: 'mp', toAccountId: 'apartado' }),
      compra('hecha', 99, { pending: false }),
      compra('de-antes', 99, { pending: undefined }),
    ]);

    expect(rutas.map((r) => [r.fromAccountId, r.toAccountId, r.total])).toEqual([
      ['apartado', 'mp', 11], ['efectivo', 'mp', 5], ['mp', 'apartado', 7],
    ]);
    expect(rutas[0]!.transactions.map((t) => t.id)).toEqual(['nueva', 'vieja']);
  });

  it('suma exacta con centavos', () => {
    expect(sumAmounts([compra('a', 0.1), compra('b', 0.2)])).toBe(0.3);
  });
});
