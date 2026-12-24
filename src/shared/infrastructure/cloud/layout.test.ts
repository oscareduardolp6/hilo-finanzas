import { describe, expect, it } from 'vitest';
import { diffState } from '../../domain/state-diff';
import type { DataState, Transaction } from '../../domain/types';
import { assembleState, buildDocs, monthOf, normalizeForCloud, planCommit } from './layout';

const tx = (id: string, date: unknown, extra: object = {}) =>
  ({ id, type: 'expense', accountId: 'a', categoryId: 'c', amount: 10, date, description: '', createdAt: 1, ...extra }) as unknown as Transaction;

const state = (transactions: Transaction[], extra: Partial<DataState> = {}): DataState => ({
  accounts: [], categories: [], transactions, installmentPlans: [], tombstones: [], benefitPrograms: [], ...extra,
});

describe('repartir y volver a armar', () => {
  it('conserva todo, y el orden dentro de cada colección', () => {
    const original = state([tx('z', '2026-01-02'), tx('a', '2026-01-02'), tx('m', '2026-02-01')], {
      accounts: ['z', 'b', 'a'].map((id) => ({ id, name: id, type: 'debito', color: '#000', initialBalance: 1 })),
      tombstones: [{ id: 'x', deletedAt: 1_700_000_000_000 }, { id: 'y', deletedAt: 1_760_000_000_000 }],
    });
    const docs = buildDocs(original);
    expect([...docs.keys()].sort()).toEqual([
      'catalog/accounts', 'catalog/benefitPrograms', 'catalog/categories', 'catalog/installmentPlans',
      'catalog/tombstones-2023-11', 'catalog/tombstones-2025-10', 'months/2026-01', 'months/2026-02',
    ]);
    expect(assembleState(docs)).toEqual(original);
  });

  it('una fecha ausente o inválida tiene su lugar, no se descarta', () => {
    for (const raro of [undefined, null, '', 'ayer', '2026-13-01', 5]) expect(monthOf(raro)).toBe('sin-fecha');
    const original = state([tx('1', undefined), tx('2', 'ayer')]);
    expect(assembleState(buildDocs(normalizeForCloud(original))).transactions).toHaveLength(2);
  });

  it('ids repetidos o ausentes (respaldos viejos) no se pisan entre sí', () => {
    const limpio = normalizeForCloud(state([tx('a', '2026-01-01'), tx('a', '2026-01-02'), tx('', '2026-01-03'), tx('a_2', '2026-01-04')]));
    const ids = limpio.transactions.map((t) => t.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids[0]).toBe('a');
    expect(assembleState(buildDocs(limpio)).transactions).toHaveLength(4);
  });

  it('un estado de antes de los beneficios y las lápidas no truena', () => {
    const viejo = { accounts: [], categories: [], transactions: [], installmentPlans: [] } as unknown as DataState;
    expect(normalizeForCloud(viejo)).toEqual(state([]));
  });
});

describe('planCommit', () => {
  const guardar = (server: DataState, antes: DataState, despues: DataState) => {
    const docs = buildDocs(server);
    const commit = planCommit(docs, diffState(antes, despues));
    for (const d of commit.docs) docs.set(d.path, d);
    return { ...commit, resultado: assembleState(docs) };
  };
  const base = state([tx('1', '2026-01-01'), tx('2', '2026-01-02')]);

  it('reenviar un alta ya guardada no hace nada', () => {
    const con = state([...base.transactions, tx('3', '2026-01-03')]);
    const { docs, effect } = guardar(con, base, con);
    expect(docs).toEqual([]);
    expect(effect).toEqual({ accounts: {}, plans: {} });
  });

  it('el efecto sale del valor vigente, no del que este dispositivo recuerda', () => {
    const otro = state([tx('1', '2026-01-01', { amount: 300, updatedAt: 5 }), tx('2', '2026-01-02')]);
    const mio = state([tx('1', '2026-01-01', { amount: 100, updatedAt: 6 }), tx('2', '2026-01-02')]);
    expect(guardar(otro, base, mio).effect.accounts).toEqual({ a: 20000 });
  });

  it('si una pierna de un ticket dividido ya no existe, no se guarda ninguna', () => {
    const pierna = (id: string, extra: object = {}) => tx(id, '2026-01-01', { split: { groupId: 'g', role: 'extra' }, ...extra });
    const antes = state([pierna('1'), pierna('2')]);
    const despues = state([pierna('1', { amount: 1, updatedAt: 9 }), pierna('2', { amount: 2, updatedAt: 9 }), pierna('3')]);
    const { docs, conflicts } = guardar(state([pierna('2')]), antes, despues);
    expect(docs).toEqual([]);
    expect(conflicts.map((c) => c.id).sort()).toEqual(['1', '2', '3']);
  });
});
