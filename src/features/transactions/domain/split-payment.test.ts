/* El dominio del pago dividido: repartir productos, partir uno cuando no hay
   combinación exacta, y que el ticket sobreviva el viaje borrador → piernas →
   borrador sin perder un centavo. */

import { describe, it, expect } from 'vitest';
import type { ExpenseTransaction, Transaction } from '../../../shared/domain/types';
import { computeBreakdownSummary, newDiscountDraft, newItemDraft } from './breakdown';
import type { PaymentDraft, TransactionFormDraft } from './form';
import {
  allocatePayment, assignItem, autoAllocate, computeItemShares, computeSplitSummary, explodeSplit,
  findRemovedExtras, findSplitGroup, implodeSplit, prunePayments,
} from './split-payment';

const item = (id: string, amount: string) => ({ ...newItemDraft(id), description: id, amount });

const pago = (id: string, amount: string, extra: Partial<PaymentDraft> = {}): PaymentDraft => ({
  id, kind: 'account', accountId: 'vales', payerName: '', amount, items: [], ...extra,
});

const ticket = (extra: Partial<TransactionFormDraft> = {}): TransactionFormDraft => ({
  date: '2026-03-10', description: 'Súper', store: 'HEB', amount: '100',
  accountId: 'debito', categoryId: 'despensa', installmentPlanId: null,
  breakdown: { items: [item('leche', '30'), item('pan', '25'), item('queso', '45')], discounts: [] },
  ...extra,
});

const sum = (xs: { cents: number }[]) => xs.reduce((s, x) => s + x.cents, 0);
const c = (itemId: string, cents: number) => ({ itemId, cents });

describe('autoAllocate', () => {
  it('encuentra la combinación exacta sin partir nada', () => {
    const items = [c('a', 3000), c('b', 2500), c('c', 4500)];

    expect(autoAllocate(7000, items)).toEqual([c('b', 2500), c('c', 4500)]);
  });

  it('sin combinación exacta parte el producto más chico que cubre el faltante', () => {
    const items = [c('a', 3000), c('b', 2500), c('c', 4500)];

    const result = autoAllocate(4000, items);

    expect(sum(result)).toBe(4000);
    // La mayor suma completa es a=30; faltan 10, y el más chico que alcanza es b.
    expect(result).toEqual([c('a', 3000), c('b', 1000)]);
  });

  it('cuadra al centavo', () => {
    const items = [c('a', 1999), c('b', 3333), c('c', 101)];

    expect(sum(autoAllocate(2500, items))).toBe(2500);
    expect(sum(autoAllocate(1, items))).toBe(1);
  });

  it('si los productos no alcanzan, los toma todos', () => {
    const items = [c('a', 1000), c('b', 500)];

    expect(autoAllocate(9000, items)).toEqual(items);
  });

  it('arriba del tope usa el reparto voraz, que cuadra igual', () => {
    const items = [c('a', 1_500_000), c('b', 900_000), c('c', 800_000)];

    const result = autoAllocate(2_500_000, items);

    expect(sum(result)).toBe(2_500_000);
  });

  it('objetivo cero o negativo no asigna nada', () => {
    expect(autoAllocate(0, [c('a', 10)])).toEqual([]);
    expect(autoAllocate(-5, [c('a', 10)])).toEqual([]);
  });
});

describe('asignaciones', () => {
  it('repartir guarda null en los productos completos y monto en el partido', () => {
    const form = allocatePayment(ticket({ payments: [pago('p1', '40')] }), 'p1');

    expect(form.payments![0]!.items).toEqual([
      { itemId: 'leche', amount: null },
      { itemId: 'pan', amount: 10 },
    ]);
  });

  it('respeta lo asignado a otro pago, incluso la parte de un producto', () => {
    const base = ticket({
      payments: [
        pago('ana', '45', { kind: 'person', payerName: 'Ana', items: [{ itemId: 'queso', amount: null }] }),
        pago('vales', '50'),
      ],
    });

    const form = allocatePayment(base, 'vales');

    // Solo quedan leche (30) y pan (25): 30 completo y 20 del pan.
    expect(form.payments![1]!.items).toEqual([
      { itemId: 'leche', amount: null },
      { itemId: 'pan', amount: 20 },
    ]);
    expect(form.payments![0]!.items).toEqual([{ itemId: 'queso', amount: null }]);

    const segundo = allocatePayment({ ...form, payments: [...form.payments!, pago('tercero', '5')] }, 'tercero');
    // Del pan quedan 5 libres: es un monto, no "el producto completo".
    expect(segundo.payments![2]!.items).toEqual([{ itemId: 'pan', amount: 5 }]);
  });

  it('asignar a mano mueve el producto completo de un pago a otro, o al principal', () => {
    const payments = [pago('p1', '30', { items: [{ itemId: 'leche', amount: null }] }), pago('p2', '30')];

    const movido = assignItem(payments, 'leche', 'p2');
    expect(movido.map(p => p.items)).toEqual([[], [{ itemId: 'leche', amount: null }]]);

    expect(assignItem(movido, 'leche', null).map(p => p.items)).toEqual([[], []]);
  });

  it('quitar un concepto o apagar el desglose suelta sus asignaciones', () => {
    const payments = [pago('p1', '55', { items: [{ itemId: 'leche', amount: null }, { itemId: 'pan', amount: null }] })];

    expect(prunePayments(payments, { items: [item('pan', '25')], discounts: [] })![0]!.items)
      .toEqual([{ itemId: 'pan', amount: null }]);
    expect(prunePayments(payments, null)![0]!.items).toEqual([]);
    expect(prunePayments(null, null)).toBeNull();
  });

  it('computeItemShares reparte un producto partido entre el extra y el principal', () => {
    const payments = [pago('p1', '20', { items: [{ itemId: 'leche', amount: 20 }] })];

    expect(computeItemShares(item('leche', '30'), payments)).toEqual([
      { paymentId: 'p1', amount: 20 },
      { paymentId: null, amount: 10 },
    ]);
    expect(computeItemShares(item('pan', '25'), payments)).toEqual([{ paymentId: null, amount: 25 }]);
  });
});

describe('computeSplitSummary', () => {
  const resumen = (form: TransactionFormDraft) =>
    computeSplitSummary(parseFloat(form.amount), form.breakdown, form.payments ?? []);

  it('el principal se queda con el resto', () => {
    const r = resumen(allocatePayment(ticket({ payments: [pago('p1', '40')] }), 'p1'));

    expect(r).toMatchObject({ mainAmount: 60, isValid: true });
    expect(r.payments[0]).toMatchObject({ assigned: 40, unassigned: 0 });
  });

  it('no valida si al principal no le queda nada', () => {
    expect(resumen(ticket({ payments: [pago('p1', '100')], breakdown: null })).isValid).toBe(false);
  });

  it('cada pago necesita monto y quién paga', () => {
    const con = (p: PaymentDraft) => resumen(ticket({ breakdown: null, payments: [p] })).isValid;

    expect(con(pago('p', ''))).toBe(false);
    expect(con(pago('p', '10', { accountId: null }))).toBe(false);
    expect(con(pago('p', '10', { kind: 'person', accountId: null, payerName: '  ' }))).toBe(false);
    expect(con(pago('p', '10', { kind: 'person', accountId: null, payerName: 'Ana' }))).toBe(true);
  });

  it('no valida si lo asignado pasa del monto del pago', () => {
    const r = resumen(ticket({ payments: [pago('p1', '20', { items: [{ itemId: 'leche', amount: null }] })] }));

    expect(r.payments[0]!.isOverAssigned).toBe(true);
    expect(r.isValid).toBe(false);
  });

  it('no valida si un producto tiene asignado más de lo que cuesta', () => {
    const r = resumen(ticket({
      breakdown: { items: [item('leche', '10')], discounts: [] },
      payments: [pago('p1', '30', { items: [{ itemId: 'leche', amount: 20 }] })],
    }));

    expect(r.hasOverAssignedItem).toBe(true);
    expect(r.isValid).toBe(false);
  });

  it('lo sin asignar de un extra tiene que caber en el "sin especificar" del principal', () => {
    // El desglose cubre los $100 completos: no hay "sin especificar" de dónde
    // sacar lo que el extra no asigne a productos.
    const sinAsignar = resumen(ticket({ payments: [pago('p1', '40')] }));
    expect(sinAsignar).toMatchObject({ isMainOverflow: true, isValid: false });

    const holgado = resumen(ticket({ amount: '150', payments: [pago('p1', '40')] }));
    expect(holgado).toMatchObject({ isMainOverflow: false, isValid: true });
  });
});

describe('explodeSplit / implodeSplit', () => {
  const conPagos = () => {
    const form = ticket({
      amount: '110',
      breakdown: {
        items: [item('leche', '30'), item('pan', '25'), item('queso', '45'), item('vino', '20')],
        discounts: [{ ...newDiscountDraft('d1'), label: 'Cupón', amount: '10' }],
      },
      payments: [
        pago('ana', '20', { kind: 'person', accountId: null, payerName: 'Ana', items: [{ itemId: 'vino', amount: null }] }),
        pago('v', '40'),
      ],
    });
    return allocatePayment(form, 'v');
  };

  const guardar = (form: TransactionFormDraft, formType: 'expense' | 'transfer' = 'expense') => {
    const { main, extras } = explodeSplit(formType, form, '2026-03-10');
    const stamped = [
      { ...main, id: 'm', split: { groupId: 'g', role: 'main' } },
      ...extras.map(e => ({ ...e, split: { groupId: 'g', role: 'extra' } })),
    ] as Transaction[];
    return stamped;
  };

  it('cada pierna lleva su parte y todas cuadran', () => {
    const [main, ana, vales] = guardar(conPagos());

    expect(main).toMatchObject({ amount: 50, accountId: 'debito', categoryId: 'despensa' });
    expect(ana).toMatchObject({ id: 'ana', type: 'expense', amount: 20, accountId: '', paidBy: 'Ana', store: 'HEB', categoryId: 'despensa' });
    expect(vales).toMatchObject({ id: 'v', amount: 40, accountId: 'vales', paidBy: null, date: '2026-03-10', description: 'Súper' });

    const legs = [main!, ana!, vales!];
    expect(legs.reduce((s, t) => s + t.amount, 0)).toBe(110);
    for (const t of legs) {
      const b = t.type !== 'income' ? t.breakdown : null;
      expect(computeBreakdownSummary(t.amount, b!).isBalanced).toBe(true);
    }
    // El descuento se queda en el principal.
    expect(legs.map(t => (t.type !== 'income' ? t.breakdown!.discounts.length : 0))).toEqual([1, 0, 0]);
    // El producto partido aparece en dos piernas con el mismo id.
    expect(vales).toMatchObject({ breakdown: { items: [{ id: 'leche', amount: 30 }, { id: 'pan', amount: 10 }] } });
    expect(main).toMatchObject({ breakdown: { items: [{ id: 'pan', amount: 15 }, { id: 'queso', amount: 45 }] } });
  });

  it('ida y vuelta reconstruye el ticket', () => {
    const form = conPagos();
    const legs = guardar(form);

    const group = findSplitGroup(legs, legs[2]!)!;
    const vuelta = implodeSplit(group);

    expect(vuelta.amount).toBe('110');
    expect(vuelta.accountId).toBe('debito');
    // Montos vueltos a sumar y en el orden original, aunque cada pierna solo
    // tenga algunos conceptos.
    expect(vuelta.breakdown!.items.map(i => [i.id, i.amount]))
      .toEqual([['leche', '30'], ['pan', '25'], ['queso', '45'], ['vino', '20']]);
    expect(vuelta.breakdown!.discounts).toMatchObject([{ id: 'd1', amount: '10' }]);
    expect(vuelta.payments).toEqual(form.payments);
  });

  it('sin desglose ninguna pierna inventa uno', () => {
    const legs = guardar(ticket({ breakdown: null, payments: [pago('v', '40')] }));

    expect(legs.map(t => (t.type !== 'income' ? t.breakdown : 'x'))).toEqual([null, null]);
    expect(implodeSplit(findSplitGroup(legs, legs[0]!)!)).toMatchObject({ amount: '100', breakdown: null });
  });

  it('si los extras se llevan todos los productos, el principal queda sin desglose y aun así se reconstruye', () => {
    const form = ticket({
      amount: '120',
      payments: [pago('v', '100', { items: ['leche', 'pan', 'queso'].map(itemId => ({ itemId, amount: null })) })],
    });
    const legs = guardar(form);

    expect(legs[0]).toMatchObject({ amount: 20, breakdown: null });
    const vuelta = implodeSplit(findSplitGroup(legs, legs[0]!)!);
    expect(vuelta.breakdown!.items).toHaveLength(3);
    expect(vuelta.payments).toEqual(form.payments);
  });

  it('en una transferencia marcada como gasto el principal es la transferencia', () => {
    const [main, extra] = guardar(ticket({
      fromAccountId: 'debito', toAccountId: 'tdc', taggedAsExpense: true, breakdown: null,
      payments: [pago('v', '40')],
    }), 'transfer');

    expect(main).toMatchObject({ type: 'transfer', amount: 60, toAccountId: 'tdc' });
    expect(extra).toMatchObject({ type: 'expense', amount: 40, accountId: 'vales', store: 'HEB' });
  });

  it('sin pierna principal que admita pagos, no hay grupo', () => {
    const legs = guardar(ticket({ breakdown: null, payments: [pago('v', '40')] }));
    const [main, extra] = legs;

    expect(findSplitGroup([extra!], extra!)).toBeNull();
    const conMsi = { ...main!, installmentPlanId: 'plan' } as Transaction;
    expect(findSplitGroup([conMsi, extra!], extra!)).toBeNull();
  });
});

describe('findRemovedExtras', () => {
  const guardados = ['p1', 'p2'].map(id => ({ id, type: 'expense' }) as ExpenseTransaction);
  const borrados = (formType: 'expense' | 'transfer', extra: Partial<TransactionFormDraft>) =>
    findRemovedExtras(guardados, formType, ticket(extra)).map(t => t.id);
  const ambos = [pago('p1', '10'), pago('p2', '10')];

  it('conservando los pagos no se borra ninguno', () => {
    expect(borrados('expense', { payments: [...ambos, pago('nuevo', '5')] })).toEqual([]);
    expect(borrados('transfer', { payments: ambos, taggedAsExpense: true })).toEqual([]);
  });

  it('quitar uno lo borra; apagar la división, todos', () => {
    expect(borrados('expense', { payments: [ambos[0]!] })).toEqual(['p2']);
    expect(borrados('expense', { payments: null })).toEqual(['p1', 'p2']);
    expect(borrados('expense', { payments: [] })).toEqual(['p1', 'p2']);
  });

  it('dejar de admitir la división (MSI o transferencia sin marcar) los borra', () => {
    expect(borrados('expense', { payments: ambos, installmentPlanId: 'plan' })).toEqual(['p1', 'p2']);
    expect(borrados('transfer', { payments: ambos, taggedAsExpense: false })).toEqual(['p1', 'p2']);
  });
});
