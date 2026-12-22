/* La marca "excluida del balance", corrida con `Deps` inyectadas. */

import { describe, it, expect } from 'vitest';
import { createDeps } from '../../../app/dependencies';
import { runRIO } from '../../../app/run';
import type { Category } from '../../../shared/domain/types';
import { setCategoryExclusion } from './set-category-exclusion';

const AHORA = 1_700_000_000_000;
const deps = createDeps({ clock: () => AHORA });

const comida: Category = { id: 'comida', name: 'Comida', icon: 'UtensilsCrossed', color: '#3F9C8B', type: 'expense', updatedAt: 1 };
const pagoTdc: Category = { id: 'tdc', name: 'Pago TDC', icon: 'CreditCard', color: '#C9A24B', type: 'expense', updatedAt: 1 };

describe('setCategoryExclusion', () => {
  it('marca la categoría, sella `updatedAt` y no toca las demás', () => {
    const original = [comida, pagoTdc];
    const categories = runRIO(setCategoryExclusion(original, 'tdc', true), deps);

    expect(categories).toEqual([comida, { ...pagoTdc, excludeFromTotals: true, updatedAt: AHORA }]);
    expect(original).toEqual([comida, pagoTdc]);
  });

  it('desmarca una que ya lo estaba', () => {
    const categories = runRIO(setCategoryExclusion([{ ...pagoTdc, excludeFromTotals: true }], 'tdc', false), deps);

    expect(categories).toEqual([{ ...pagoTdc, excludeFromTotals: false, updatedAt: AHORA }]);
  });
});
