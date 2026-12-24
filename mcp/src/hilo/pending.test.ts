import { describe, expect, it } from 'vitest';
import { buildDocs } from '../../../src/shared/infrastructure/cloud/layout';
import type { DataState, Transaction } from '../../../src/shared/domain/types';
import { encodeFields } from '../firestore/values';
import type { RestFields } from '../firestore/values';
import { pendingTransfers } from './pending';

const t = (id: string, amount: number, extra: object = {}) => ({
  id, type: 'transfer', fromAccountId: 'ap', toAccountId: 'mp', taggedAsExpense: true, categoryId: 'cine',
  amount, date: '2027-01-05', description: id, pending: true, createdAt: 1, ...extra,
}) as Transaction;

function consultar(transactions: Transaction[], args = {}) {
  const state: DataState = {
    accounts: [
      { id: 'ap', name: 'Apartado', type: 'debito', color: '#000', initialBalance: 0 },
      { id: 'mp', name: 'Mercado Pago', type: 'debito', color: '#000', initialBalance: 0 },
    ],
    categories: [{ id: 'cine', name: 'Cine', icon: 'x', color: '#000', type: 'expense' }],
    transactions, installmentPlans: [], tombstones: [], benefitPrograms: [],
  };
  const docs = new Map<string, RestFields>([
    ['users/u/meta/current', encodeFields({ dataset: 'd' })],
    ['users/u/datasets/d/readModels/balances', encodeFields({ accounts: {}, plans: {} })],
  ]);
  for (const [path, { records, order }] of buildDocs(state)) {
    docs.set(`users/u/datasets/d/${path}`, encodeFields({ [path.startsWith('months/') ? 'transactions' : 'records']: records, order }));
  }
  const get = async (paths: readonly string[]) => new Map(paths.map((p) => [p, docs.get(p) ?? null]));
  return pendingTransfers({ db: { get }, uid: 'u', now: () => Date.UTC(2027, 0, 10, 18) }, args);
}

describe('consultar_pendientes', () => {
  it('suma por ruta, cruza el año y no cuenta lo ya hecho ni lo normal', async () => {
    const r = await consultar([
      t('Palomitas', 200), t('Agua', 20, { date: '2026-11-30' }), t('Regreso', 5.5, { fromAccountId: 'mp', toAccountId: 'ap' }),
      t('Hecha', 99, { pending: false }), t('De antes', 99, { pending: undefined }),
      t('Muy vieja', 99, { date: '2026-10-31' }),
    ]);
    expect(r).toEqual({
      meses_revisados: { desde: '2026-11', hasta: '2027-01' },
      total_por_transferir: 225.5,
      transferencias: [
        { de: 'Apartado', a: 'Mercado Pago', total: 220, movimientos: [
          { fecha: '2027-01-05', monto: 200, descripcion: 'Palomitas', tienda: undefined, categoria: 'Cine' },
          { fecha: '2026-11-30', monto: 20, descripcion: 'Agua', tienda: undefined, categoria: 'Cine' },
        ] },
        { de: 'Mercado Pago', a: 'Apartado', total: 5.5, movimientos: [
          { fecha: '2027-01-05', monto: 5.5, descripcion: 'Regreso', tienda: undefined, categoria: 'Cine' },
        ] },
      ],
    });
  });

  it('sin pendientes da cero, y no acepta campos inventados', async () => {
    expect(await consultar([])).toMatchObject({ total_por_transferir: 0, transferencias: [] });
    await expect(consultar([], { mes: '2027-01' })).rejects.toThrow(/desconocido/);
  });
});
