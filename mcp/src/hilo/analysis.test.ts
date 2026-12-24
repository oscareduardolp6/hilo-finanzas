import { describe, expect, it } from 'vitest';
import { buildDocs } from '../../../src/shared/infrastructure/cloud/layout';
import type { DataState, Transaction } from '../../../src/shared/domain/types';
import type { Docs } from '../firestore/client';
import { encodeFields } from '../firestore/values';
import type { RestFields } from '../firestore/values';
import { MAX_MONTHS, parsePeriod, search, summarize } from './analysis';
import { InvalidInput } from './input';

const t = (id: string, extra: object) => ({ id, type: 'expense', accountId: 'nu', categoryId: 'comida', amount: 10, date: '2026-12-01', description: '', createdAt: 1, ...extra }) as Transaction;

const state = (transactions: Transaction[]): DataState => ({
  accounts: [
    { id: 'nu', name: 'Nu', type: 'debito', color: '#000', initialBalance: 0 },
    { id: 'amex', name: 'Amex', type: 'credito', color: '#000', initialBalance: 0 },
  ],
  categories: [
    { id: 'comida', name: 'Comida', icon: 'x', color: '#000', type: 'expense' },
    { id: 'regalos', name: 'Regalos', icon: 'x', color: '#000', type: 'expense' },
    { id: 'tdc', name: 'Pago TDC', icon: 'x', color: '#000', type: 'expense', excludeFromTotals: true },
    { id: 'sueldo', name: 'Sueldo', icon: 'x', color: '#000', type: 'income' },
  ],
  transactions,
  installmentPlans: [{ id: 'tv', description: 'Pantalla', totalAmount: 900, installmentsCount: 3, categoryId: 'comida', startDate: '2026-01-01' }],
  tombstones: [], benefitPrograms: [],
});

/** Firestore de mentira, con los documentos en su forma real. */
function hilo(transactions: Transaction[]) {
  const docs = new Map<string, RestFields>([
    ['users/u/meta/current', encodeFields({ dataset: 'd' })],
    ['users/u/datasets/d/readModels/balances', encodeFields({ accounts: {}, plans: {} })],
  ]);
  for (const [path, { records, order }] of buildDocs(state(transactions))) {
    docs.set(`users/u/datasets/d/${path}`, encodeFields({ [path.startsWith('months/') ? 'transactions' : 'records']: records, order }));
  }
  const reads: string[][] = [];
  const get = async (paths: readonly string[]): Promise<Docs> => {
    reads.push([...paths]);
    return new Map(paths.map((p) => [p, docs.get(p) ?? null]));
  };
  // Las 23:00 del 23 de diciembre en México: en UTC ya es 24.
  const deps = { db: { get }, uid: 'u', now: () => Date.UTC(2026, 11, 24, 5) };
  return {
    reads,
    resumen: (args = {}) => summarize(deps, args),
    buscar: (args = {}) => search(deps, { desde: '2026-12-01', hasta: '2026-12-31', ...args }),
  };
}

describe('periodo', () => {
  const today = '2026-12-23';
  const ends = (args: object) => { const m = parsePeriod(args as Record<string, unknown>, today); return [m[0], m.at(-1), m.length]; };
  it('por defecto, 12 meses completos y el actual', () => expect(ends({})).toEqual(['2025-12', '2026-12', 13]));
  it('acepta solo un extremo', () => {
    expect(ends({ desde: '2026-10' })).toEqual(['2026-10', '2026-12', 3]);
    expect(ends({ desde: '2024-02' })).toEqual(['2024-02', '2025-02', 13]);
    expect(ends({ hasta: '2026-01' })).toEqual(['2025-01', '2026-01', 13]);
  });
  it('cruza el año', () => expect(parsePeriod({ desde: '2025-11', hasta: '2026-02' }, today)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']));
  it.each([{ desde: '2026-13' }, { desde: '2026-1' }, { desde: 'enero' }, { desde: 202601 }, { desde: '2026-05', hasta: '2026-04' }, { desde: '2025-01', hasta: '2026-02' }])(
    'rechaza %o', (args) => expect(() => parsePeriod(args, today)).toThrow(InvalidInput));
});

describe('resumen_gastos', () => {
  it('lee solo los meses pedidos, en una petición después del apuntador', async () => {
    const h = hilo([]);
    await h.resumen();
    expect(h.reads).toHaveLength(2);
    expect(h.reads[1]!.filter((p) => p.includes('/months/'))).toHaveLength(MAX_MONTHS);
  });

  it('da totales, evolución por categoría y tiendas, y avisa de lo que falta', async () => {
    const r = await hilo([
      t('a', { amount: 0.1, date: '2026-10-05', store: 'OXXO' }), t('b', { amount: 0.2, date: '2026-10-06', store: 'Oxxo' }),
      t('c', { amount: 100, categoryId: 'regalos' }), t('d', { amount: 5000, categoryId: 'tdc' }),
      t('e', { type: 'income', amount: 900, categoryId: 'sueldo' }),
    ]).resumen({ desde: '2026-10' });
    expect(r).toMatchObject({
      periodo: { desde: '2026-10', hasta: '2026-12' }, mes_en_curso_incompleto: '2026-12', meses_sin_movimientos: ['2026-11'],
      total: { gasto: 100.3, ingreso: 900 },
      meses: [{ mes: '2026-10', gasto: 0.3, compras: 2 }, { mes: '2026-12', gasto: 100, ingreso: 900 }],
      gasto_por_categoria: [{ id: 'regalos', total: 100, por_mes: { '2026-12': 100 } }, { id: 'comida', total: 0.3, por_mes: { '2026-10': 0.3 } }],
      gasto_por_tienda: [{ nombre: 'OXXO', total: 0.3, compras: 2 }], gasto_sin_tienda: 100,
      categorias_excluidas_de_los_totales: [{ id: 'tdc', nombre: 'Pago TDC', tipo: 'gasto', total: 5000 }],
    });
  });

  it('las tiendas que no caben se suman aparte', async () => {
    const r = await hilo(Array.from({ length: 35 }, (_, i) => t(`t${i}`, { amount: i + 1, store: `Tienda ${i}` }))).resumen();
    expect(r.gasto_por_tienda).toHaveLength(30);
    expect(r.otras_tiendas).toEqual({ cuantas: 5, total: 15 });
  });

  it('rechaza un campo desconocido', () => expect(hilo([]).resumen({ mes: '2026-12' })).rejects.toThrow(InvalidInput));
});

describe('buscar_movimientos', () => {
  const datos = () => hilo([
    t('cafe', { amount: 50, date: '2026-12-02', store: 'Oxxo Centro', description: 'Café' }),
    t('cena', {
      amount: 500, date: '2026-12-03', store: 'El Sato',
      breakdown: { items: [{ id: 'i', description: 'Nigiris', amount: 200, quantity: 2, unitPrice: 100, categoryId: 'regalos', size: null, brand: null }], discounts: [] },
    }),
    t('ana', { amount: 40, date: '2026-12-03', accountId: '', paidBy: 'Ana Secreta', split: { groupId: 'g', role: 'extra' } }),
    t('pago', { type: 'transfer', amount: 300, date: '2026-12-04', fromAccountId: 'nu', toAccountId: 'amex', taggedAsExpense: true, installmentPlanId: 'tv' }),
    t('mover', { type: 'transfer', amount: 999, date: '2026-12-05', fromAccountId: 'nu', toAccountId: 'amex', taggedAsExpense: false, categoryId: null }),
    t('tdc', { amount: 5000, date: '2026-12-06', categoryId: 'tdc' }),
    t('sueldo', { type: 'income', amount: 9000, date: '2026-12-15', categoryId: 'sueldo' }),
    t('noviembre', { amount: 7, date: '2026-11-30' }),
  ]);
  const montos = async (args: object) => (await datos().buscar(args)).movimientos.map((m) => m.monto);

  it('por fechas exactas, del más reciente al más viejo, o por monto', async () => {
    expect(await montos({})).toEqual([9000, 5000, 999, 300, 500, 40, 50]);
    expect(await montos({ desde: '2026-11-30', hasta: '2026-12-02' })).toEqual([50, 7]);
    expect(await montos({ orden: 'monto', limite: 2 })).toEqual([9000, 5000]);
  });

  it('los filtros se combinan', async () => {
    expect(await montos({ tipo: 'gasto' })).toEqual([5000, 300, 500, 40, 50]);
    expect(await montos({ tipo: 'transferencia' })).toEqual([999, 300]);
    expect(await montos({ cuenta_id: 'amex', tipo: 'gasto' })).toEqual([300]);
    expect(await montos({ tienda: 'OXXO' })).toEqual([50]);
    expect(await montos({ texto: 'cafe' })).toEqual([50]);
    expect(await montos({ texto: 'nigiri' })).toEqual([500]);
    expect(await montos({ texto: 'pantalla' })).toEqual([300]);
  });

  it('dice cuántos quedaron fuera, y suma todos los encontrados', async () => {
    const r = await datos().buscar({ tipo: 'gasto', limite: 1 });
    expect(r).toMatchObject({ encontrados: 5, mostrados: 1, fuera_por_el_limite: 4, total_gasto: 890, no_sumado_por_categoria_excluida: 5000 });
  });

  it('por categoría cuenta solo su parte, igual que el resumen', async () => {
    const h = datos();
    const { gasto_por_categoria } = await h.resumen({ desde: '2026-12', hasta: '2026-12' });
    for (const { id, total } of gasto_por_categoria) expect((await h.buscar({ categoria_id: id })).total_gasto).toBe(total);
    expect((await h.buscar({ categoria_id: 'regalos' })).movimientos).toMatchObject([{ monto: 500, monto_en_esta_categoria: 200 }]);
    expect(await h.buscar({ categoria_id: 'tdc' })).toMatchObject({ total_gasto: 5000, categoria_excluida_de_los_totales: true });
  });

  it('el detalle trae cuenta, conceptos y plan, pero nunca quién pagó', async () => {
    const r = await datos().buscar({});
    expect(r.movimientos.find((m) => m.monto === 500)).toMatchObject({ cuenta: 'Nu', conceptos: [{ descripcion: 'Nigiris', monto: 200, cantidad: 2, categoria: 'Regalos' }] });
    expect(r.movimientos.find((m) => m.monto === 300)).toMatchObject({ cuenta_origen: 'Nu', cuenta_destino: 'Amex', cuenta_como_gasto: true, abono_a_plan_msi: 'Pantalla' });
    expect(r.movimientos.find((m) => m.monto === 40)).toMatchObject({ pago_otra_persona: true, ticket_dividido: 'g' });
    expect(JSON.stringify(r)).not.toContain('Secreta');
    expect((await datos().buscar({ texto: 'secreta' })).encontrados).toBe(0);
  });

  it.each([
    { desde: '2026-02-30' }, { desde: undefined }, { desde: '2027-01-01' }, { desde: '2025-01-01' }, { tipo: 'msi' }, { tipo: 'toString' },
    { orden: 'x' }, { limite: 0 }, { limite: 201 }, { limite: '5' }, { categoria_id: 'x' }, { cuenta_id: 'x' }, { categoria: 'comida' },
  ])('rechaza %o', (args) => expect(datos().buscar(args)).rejects.toThrow(InvalidInput));
});
