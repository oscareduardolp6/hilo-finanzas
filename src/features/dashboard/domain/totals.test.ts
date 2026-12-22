/* Los totales del mes. La suite de regresión ya los cubre por el barrel; esto
   fija lo que ella no mira: el color de fallback y el argumento que lo elige. */

import { describe, it, expect } from 'vitest';
import { COLORS } from '../../../shared/design/tokens';
import type { Category, Transaction } from '../../../shared/domain/types';
import { computeCategoryTotals, computeTotalExpense, computeTotalIncome } from './totals';

const comida: Category = {
  id: 'comida', name: 'Comida', icon: 'UtensilsCrossed', color: '#3F9C8B', type: 'expense',
};

const gasto = (amount: number, categoryId: string): Transaction => ({
  id: `g${amount}`, type: 'expense', date: '2026-03-02', amount, description: '',
  accountId: 'a1', categoryId,
});

const transferencia = (amount: number, taggedAsExpense: boolean, categoryId: string | null): Transaction => ({
  id: `t${amount}`, type: 'transfer', date: '2026-03-03', amount, description: '',
  fromAccountId: 'a1', toAccountId: 'a2', taggedAsExpense, categoryId,
});

const ingreso = (amount: number): Transaction => ({
  id: `i${amount}`, type: 'income', date: '2026-03-01', amount, description: '',
  accountId: 'a1', categoryId: 'sueldo',
});

describe('computeTotalExpense', () => {
  it('una transferencia marcada como gasto sí suma; sin marcar, no', () => {
    // El concepto central: pagar la tarjeta cuenta como gasto por categoría sin
    // volver a restar del saldo total.
    const txns = [gasto(100, 'comida'), transferencia(200, true, 'comida'), transferencia(999, false, null)];
    expect(computeTotalExpense(txns)).toBe(300);
  });
});

describe('computeTotalIncome', () => {
  it('solo los ingresos', () => {
    expect(computeTotalIncome([ingreso(1000), gasto(100, 'comida')])).toBe(1000);
  });
});

describe('computeCategoryTotals', () => {
  it('agrupa por categoría y ordena de mayor a menor', () => {
    const otra: Category = { ...comida, id: 'ropa', name: 'Ropa' };
    const totals = computeCategoryTotals(
      [gasto(50, 'comida'), gasto(30, 'comida'), gasto(200, 'ropa')],
      [comida, otra],
    );
    expect(totals.map(t => [t.name, t.total])).toEqual([['Ropa', 200], ['Comida', 80]]);
  });

  it('una categoría borrada cae a "Otros" con el color por defecto', () => {
    // El default reproduce el de antes del refactor, que es lo que hace que la
    // llamada de dos argumentos siga significando lo mismo.
    const [total] = computeCategoryTotals([gasto(10, 'fantasma')], []);
    expect(total).toMatchObject({ name: 'Otros', icon: 'MoreHorizontal', color: COLORS.textMuted });
  });

  it('el color de fallback se puede elegir', () => {
    const [total] = computeCategoryTotals([gasto(10, 'fantasma')], [], '#ff0000');
    expect(total!.color).toBe('#ff0000');
  });

  it('una transferencia marcada como gasto pero sin categoría no cuenta', () => {
    // No hay dónde sumarla; inventarle una categoría sería peor.
    expect(computeCategoryTotals([transferencia(10, true, null)], [comida])).toEqual([]);
  });
});

describe('computeCategoryTotals con desglose', () => {
  const regalos: Category = { id: 'regalos', name: 'Regalos', icon: 'Gift', color: '#C15C7A', type: 'expense' };

  it('reparte por la categoría de cada renglón; lo no desglosado va a la del movimiento', () => {
    const cena: Transaction = {
      id: 'sato', type: 'expense', date: '2026-03-02', amount: 5000, description: 'El Sato',
      accountId: 'a1', categoryId: 'comida',
      breakdown: {
        items: [{ id: 'i1', description: 'Lo del amigo', amount: 1500, quantity: null, unitPrice: null, categoryId: 'regalos', size: null, brand: null }],
        discounts: [],
      },
    };
    const totals = computeCategoryTotals([cena], [comida, regalos]);

    expect(totals.map(t => [t.id, t.total])).toEqual([['comida', 3500], ['regalos', 1500]]);
    // El gasto total del mes no cambia: sigue siendo lo pagado.
    expect(computeTotalExpense([cena])).toBe(5000);
  });

  it('un descuento resta de su categoría (Café suma lo pagado)', () => {
    const cafe: Transaction = {
      id: 'sb', type: 'transfer', date: '2026-03-02', amount: 174, description: 'Starbucks',
      fromAccountId: 'a1', toAccountId: 'amex', taggedAsExpense: true, categoryId: 'comida',
      breakdown: {
        items: [{ id: 'i1', description: 'Latte', amount: 200, quantity: null, unitPrice: null, categoryId: null, size: null, brand: null }],
        discounts: [{ id: 'd1', label: 'Amex', amount: 26, categoryId: null, benefitProgramId: null }],
      },
    };
    expect(computeCategoryTotals([cafe], [comida]).map(t => [t.id, t.total])).toEqual([['comida', 174]]);
  });

  it('una categoría que el desglose deja en cero o negativa no entra a la dona', () => {
    const raro: Transaction = {
      id: 'r', type: 'expense', date: '2026-03-02', amount: 100, description: '',
      accountId: 'a1', categoryId: 'comida',
      breakdown: { items: [], discounts: [{ id: 'd1', label: 'x', amount: 10, categoryId: 'regalos', benefitProgramId: null }] },
    };
    expect(computeCategoryTotals([raro], [comida, regalos]).map(t => t.id)).toEqual(['comida']);
  });
});

describe('ticket dividido', () => {
  it('la parte de otra persona sí cuenta como gasto y suma a su categoría', () => {
    const deAna = { ...gasto(40, 'comida'), accountId: '', paidBy: 'Ana' } as Transaction;
    const txns = [gasto(100, 'comida'), deAna];

    expect(computeTotalExpense(txns)).toBe(140);
    expect(computeCategoryTotals(txns, [comida])).toMatchObject([{ id: 'comida', total: 140 }]);
  });
});

describe('categorías excluidas del balance', () => {
  const pagoTdc: Category = { ...comida, id: 'tdc', name: 'Pago TDC', excludeFromTotals: true };
  const cats = [comida, pagoTdc];
  const renglon = (id: string, amount: number, categoryId: string | null) => ({
    id, description: id, amount, quantity: null, unitPrice: null, categoryId, size: null, brand: null,
  });
  const ticket = (amount: number, categoryId: string, items: ReturnType<typeof renglon>[], descuento = 0): Transaction => ({
    id: 'ticket', type: 'expense', date: '2026-03-02', amount, description: '', accountId: 'a1', categoryId,
    breakdown: {
      items,
      discounts: descuento ? [{ id: 'd1', label: 'x', amount: descuento, categoryId: null, benefitProgramId: null }] : [],
    },
  });
  const sumaDona = (txns: Transaction[]) => computeCategoryTotals(txns, cats).reduce((s, c) => s + c.total, 0);

  it('el pago de la TDC no cuenta doble lo que ya se registró al comprar', () => {
    const txns = [transferencia(10000, true, 'comida'), gasto(10000, 'tdc')];

    expect(computeTotalExpense(txns, cats)).toBe(10000);
    expect(computeCategoryTotals(txns, cats).map(t => [t.id, t.total])).toEqual([['comida', 10000]]);
  });

  it('una transferencia marcada como gasto se excluye igual; sin categoría sigue contando', () => {
    expect(computeTotalExpense([transferencia(200, true, 'tdc'), transferencia(50, true, null)], cats)).toBe(50);
  });

  it('de un ticket desglosado solo se resta el renglón excluido', () => {
    const txns = [ticket(500, 'comida', [renglon('a', 120, 'tdc'), renglon('b', 80, null)])];

    expect(computeTotalExpense(txns, cats)).toBeCloseTo(380);
    expect(sumaDona(txns)).toBeCloseTo(380);
  });

  it('con descuento, el total sigue cuadrando con la dona', () => {
    const txns = [ticket(450, 'comida', [renglon('a', 120, 'tdc'), renglon('b', 380, null)], 50)];

    expect(computeTotalExpense(txns, cats)).toBeCloseTo(330);
    expect(sumaDona(txns)).toBeCloseTo(330);
  });

  it('un ticket excluido por completo da exactamente 0, sin residuo de coma flotante', () => {
    const txns = [ticket(0.3, 'tdc', [renglon('a', 0.1, null), renglon('b', 0.2, null)])];

    expect(computeTotalExpense(txns, cats)).toBe(0);
    expect(computeCategoryTotals(txns, cats)).toEqual([]);
  });

  it('un ingreso en una categoría excluida no suma', () => {
    const sueldo: Category = { ...comida, id: 'sueldo', type: 'income' };

    expect(computeTotalIncome([ingreso(1000)], [sueldo])).toBe(1000);
    expect(computeTotalIncome([ingreso(1000)], [{ ...sueldo, excludeFromTotals: true }])).toBe(0);
  });
});
