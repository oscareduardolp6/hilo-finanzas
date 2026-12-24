/* Los casos de uso de movimientos, con `Deps` inyectadas: reloj e ids fijos, así
   que el resultado se compara entero. Sin React, sin IndexedDB, sin mocks. */

import { describe, it, expect } from 'vitest';
import { createDeps } from '../../../app/dependencies';
import { runRIO } from '../../../app/run';
import type { Transaction } from '../../../shared/domain/types';
import { deleteTransaction, resetTransactions } from './delete-transaction';
import { saveTransaction } from './save-transaction';

/** 2026-09-04 en hora local: el "hoy" que el caso de uso deriva del reloj. */
const AHORA = new Date(2026, 8, 4, 12, 0, 0).getTime();

const deps = createDeps({ clock: () => AHORA, idGenerator: () => 'txn_fijo' });

const gasto = {
  id: 't1', type: 'expense', date: '2026-01-15', amount: 100, description: 'Súper',
  accountId: 'a1', categoryId: 'comida', store: null, installmentPlanId: null,
  size: null, brand: null, quantity: null, createdAt: 1, updatedAt: 1,
} as Transaction;

const base = { date: '2026-01-15', description: 'Tacos', amount: '250' };

describe('saveTransaction', () => {
  it('sin editingId lo agrega al final, con id y marcas de tiempo', () => {
    const { transactions, toast } = runRIO(
      saveTransaction(
        { transactions: [gasto], formType: 'income', editingId: null },
        { ...base, accountId: 'a1', categoryId: 'sueldo' },
      ),
      deps,
    );

    expect(toast).toBe('Movimiento agregado');
    expect(transactions).toHaveLength(2);
    expect(transactions[1]).toEqual({
      id: 'txn_fijo', type: 'income', date: '2026-01-15', description: 'Tacos', amount: 250,
      accountId: 'a1', categoryId: 'sueldo', benefitProgramId: null, createdAt: AHORA, updatedAt: AHORA,
    });
  });

  it('con editingId edita ese movimiento y conserva su createdAt', () => {
    const { transactions, toast } = runRIO(
      saveTransaction(
        { transactions: [gasto], formType: 'expense', editingId: 't1' },
        { ...base, amount: '999', accountId: 'a1', categoryId: 'comida' },
      ),
      deps,
    );

    expect(toast).toBe('Movimiento actualizado');
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({ id: 't1', amount: 999, createdAt: 1, updatedAt: AHORA });
  });

  it('sin fecha en el borrador usa el día del reloj inyectado, no el real', () => {
    const { transactions } = runRIO(
      saveTransaction(
        { transactions: [], formType: 'expense', editingId: null },
        { date: '', description: '', amount: '10', accountId: 'a1', categoryId: 'c1' },
      ),
      deps,
    );

    expect(transactions[0]?.date).toBe('2026-09-04');
  });

  it('no muta la colección que recibe', () => {
    const original = [gasto];
    runRIO(
      saveTransaction({ transactions: original, formType: 'expense', editingId: null }, { ...base }),
      deps,
    );
    expect(original).toEqual([gasto]);
  });

  it('construirlo no toca el reloj: solo correrlo', () => {
    let usos = 0;
    const espia = createDeps({ clock: () => { usos += 1; return AHORA; }, idGenerator: () => 'x' });

    const useCase = saveTransaction({ transactions: [], formType: 'expense', editingId: null }, { ...base });
    expect(usos).toBe(0);

    runRIO(useCase, espia);
    expect(usos).toBe(1);
  });
});

describe('deleteTransaction', () => {
  it('lo quita y deja una lápida', () => {
    const { transactions, tombstones, toast } = runRIO(
      deleteTransaction({ transactions: [gasto], tombstones: [] }, 't1'),
      deps,
    );

    expect(toast).toBe('Movimiento eliminado');
    expect(transactions).toEqual([]);
    expect(tombstones).toEqual([{ id: 't1', deletedAt: AHORA }]);
  });
});

describe('resetTransactions', () => {
  it('vacía la colección y deja una lápida por cada movimiento', () => {
    const otro = { ...gasto, id: 't2' } as Transaction;

    const { transactions, tombstones, toast } = runRIO(
      resetTransactions({ transactions: [gasto, otro], tombstones: [{ id: 'viejo', deletedAt: 1 }] }),
      deps,
    );

    expect(toast).toBe('Movimientos borrados');
    expect(transactions).toEqual([]);
    // Las lápidas previas se conservan: son las que propagan borrados anteriores.
    expect(tombstones).toEqual([
      { id: 'viejo', deletedAt: 1 },
      { id: 't1', deletedAt: AHORA },
      { id: 't2', deletedAt: AHORA },
    ]);
  });
});

describe('ticket dividido', () => {
  /** Ids con consecutivo: aquí sí importa que no se repitan. */
  const conIds = () => {
    let n = 0;
    return createDeps({ clock: () => AHORA, idGenerator: (p?: string) => `${p}_${++n}` });
  };
  const pagos = [
    { id: 'p_vales', kind: 'account' as const, accountId: 'vales', payerName: '', amount: '100', items: [] },
    { id: 'p_ana', kind: 'person' as const, accountId: null, payerName: 'Ana', amount: '50', items: [] },
  ];
  const borrador = { ...base, accountId: 'a1', categoryId: 'comida', payments: pagos };
  const alta = () => runRIO(
    saveTransaction({ transactions: [gasto], tombstones: [], formType: 'expense', editingId: null }, borrador),
    conIds(),
  );

  it('el alta crea una pierna por pago, ligadas por el mismo grupo', () => {
    const { transactions, tombstones, toast } = alta();

    expect(toast).toBe('Movimiento agregado');
    expect(tombstones).toEqual([]);
    expect(transactions.slice(1)).toMatchObject([
      { id: 'txn_2', amount: 100, accountId: 'a1', split: { groupId: 'split_1', role: 'main' } },
      { id: 'p_vales', amount: 100, accountId: 'vales', split: { groupId: 'split_1', role: 'extra' }, createdAt: AHORA },
      { id: 'p_ana', amount: 50, accountId: '', paidBy: 'Ana', split: { groupId: 'split_1', role: 'extra' } },
    ]);
  });

  it('editar quitando un pago actualiza las demás piernas y deja lápida', () => {
    const previas = alta().transactions.map((t) => ({ ...t, createdAt: 1 }));

    const { transactions, tombstones, toast } = runRIO(
      saveTransaction(
        { transactions: previas, tombstones: [], formType: 'expense', editingId: 'txn_2' },
        { ...borrador, payments: [{ ...pagos[0]!, amount: '70' }] },
      ),
      conIds(),
    );

    expect(toast).toBe('Movimiento actualizado');
    expect(tombstones).toEqual([{ id: 'p_ana', deletedAt: AHORA }]);
    expect(transactions.map((t) => [t.id, t.amount, t.createdAt])).toEqual([
      ['t1', 100, 1], ['txn_2', 180, 1], ['p_vales', 70, 1],
    ]);
    // El grupo se conserva.
    expect(transactions[1]).toMatchObject({ split: { groupId: 'split_1', role: 'main' } });
  });

  it('quitar todos los pagos deja un movimiento normal por el total', () => {
    const { transactions, tombstones } = runRIO(
      saveTransaction(
        { transactions: alta().transactions, tombstones: [], formType: 'expense', editingId: 'txn_2' },
        { ...borrador, payments: null },
      ),
      conIds(),
    );

    expect(transactions).toHaveLength(2);
    expect(transactions[1]).toMatchObject({ id: 'txn_2', amount: 250, split: null });
    expect(tombstones.map((t) => t.id)).toEqual(['p_vales', 'p_ana']);
  });

  it('dividir un movimiento que ya existía agrega las piernas', () => {
    const { transactions } = runRIO(
      saveTransaction({ transactions: [gasto], formType: 'expense', editingId: 't1' }, borrador),
      conIds(),
    );

    expect(transactions.map((t) => t.id)).toEqual(['t1', 'p_vales', 'p_ana']);
    expect(transactions[0]).toMatchObject({ amount: 100, createdAt: 1, split: { role: 'main' } });
  });

  it('sin dividir no aparecen campos nuevos en el movimiento', () => {
    const { transactions } = runRIO(
      saveTransaction({ transactions: [gasto], formType: 'expense', editingId: 't1' }, { ...base, accountId: 'a1' }),
      deps,
    );

    expect(transactions[0]).not.toHaveProperty('split');
    expect(transactions[0]).not.toHaveProperty('paidBy');
  });

  it('borrar cualquier pierna borra el ticket entero, una lápida por pierna', () => {
    const { transactions } = alta();

    const result = runRIO(deleteTransaction({ transactions, tombstones: [] }, 'p_ana'), deps);

    expect(result.transactions).toEqual([gasto]);
    expect(result.tombstones.map((t) => t.id).sort()).toEqual(['p_ana', 'p_vales', 'txn_2']);
  });

  it('una pierna huérfana (sin principal) se borra sola', () => {
    const huerfanas = alta().transactions.filter((t) => t.id !== 'txn_2');

    const result = runRIO(deleteTransaction({ transactions: huerfanas, tombstones: [] }, 'p_ana'), deps);

    expect(result.transactions.map((t) => t.id)).toEqual(['t1', 'p_vales']);
  });
});

describe('transferencia pendiente', () => {
  const draft = { ...base, fromAccountId: 'a1', toAccountId: 'a2', taggedAsExpense: true, categoryId: 'comida' };
  const save = (transactions: Transaction[], editingId: string | null, extra: object) =>
    runRIO(saveTransaction({ transactions, formType: 'transfer', editingId }, { ...draft, ...extra }), deps).transactions;

  it('si nunca se tocó la marca, el campo ni se escribe', () => {
    expect(save([], null, {})[0]).not.toHaveProperty('pending');
  });

  it('se crea, se conserva al editar otra cosa y se puede apagar', () => {
    const creada = save([], null, { pending: true });
    expect(creada[0]).toMatchObject({ pending: true, amount: 250 });
    const editada = save(creada, 'txn_fijo', { pending: true, amount: '300' });
    expect(editada[0]).toMatchObject({ pending: true, amount: 300 });
    expect(save(editada, 'txn_fijo', { pending: false })[0]).toMatchObject({ pending: false });
  });

  it('en un ticket dividido solo espera el pago principal: los extra ya se hicieron', () => {
    const [main, extra] = save([], null, {
      pending: true, payments: [{ id: 'p1', kind: 'account', accountId: 'a3', payerName: '', amount: '50', items: [] }],
    });
    expect(main).toMatchObject({ type: 'transfer', amount: 200, pending: true });
    expect(extra).toMatchObject({ type: 'expense', amount: 50 });
    expect(extra).not.toHaveProperty('pending');
  });

  it('un gasto normal nunca queda pendiente', () => {
    const { transactions } = runRIO(
      saveTransaction({ transactions: [], formType: 'expense', editingId: null }, { ...base, accountId: 'a1', categoryId: 'comida', pending: true }), deps);
    expect(transactions[0]).not.toHaveProperty('pending');
  });
});
