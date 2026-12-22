/* La hoja "Excluir del balance" por su container. */

import { describe, it, expect } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import type { Category } from '../../../shared/domain/types';
import { AHORA, renderFeature } from '../../../test/render-feature';
import { ExcludedCategoriesContainer } from './containers/ExcludedCategoriesContainer';

const pagoTdc: Category = { id: 'tdc', name: 'Pago TDC', icon: 'CreditCard', color: '#C9A24B', type: 'expense' };
const comida: Category = { id: 'comida', name: 'Comida', icon: 'UtensilsCrossed', color: '#3F9C8B', type: 'expense' };
const sueldo: Category = { id: 'sueldo', name: 'Sueldo', icon: 'Briefcase', color: '#6FA8A0', type: 'income' };

async function abrir(categories: Category[] = [pagoTdc, comida, sueldo], desktop = false) {
  const rendered = await renderFeature(<ExcludedCategoriesContainer desktop={desktop} />, { state: { categories } });
  expect(screen.queryByText('Excluir del balance')).not.toBeInTheDocument();
  act(() => rendered.store.getState().setExclusionsModalOpen(true));
  await screen.findByText('Excluir del balance');
  return rendered;
}

describe('hoja de categorías excluidas', () => {
  it('el interruptor marca y desmarca la categoría', async () => {
    const { user, store } = await abrir();
    const interruptor = screen.getByRole('switch', { name: 'Pago TDC' });
    // Sin el campo (dato viejo) se lee como no excluida.
    expect(interruptor).toHaveAttribute('aria-checked', 'false');

    await user.click(interruptor);
    expect(interruptor).toHaveAttribute('aria-checked', 'true');
    expect(store.getState().categories).toEqual([
      { ...pagoTdc, excludeFromTotals: true, updatedAt: AHORA }, comida, sueldo,
    ]);

    await user.click(interruptor);
    expect(interruptor).toHaveAttribute('aria-checked', 'false');
    expect(store.getState().categories[0]!.excludeFromTotals).toBe(false);
  });

  it('separa gastos de ingresos', async () => {
    await abrir();
    const nombres = (bloque: string) => within(screen.getByRole('group', { name: bloque }))
      .getAllByRole('switch').map(b => b.textContent);

    expect(nombres('Gastos')).toEqual(['Pago TDC', 'Comida']);
    expect(nombres('Ingresos')).toEqual(['Sueldo']);
  });

  it('un tipo sin categorías no pinta su bloque', async () => {
    await abrir([comida]);
    expect(screen.queryByRole('group', { name: 'Ingresos' })).not.toBeInTheDocument();
  });

  it('se cierra con su botón, también en escritorio', async () => {
    const { user, store } = await abrir(undefined, true);
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(store.getState().exclusionsModalOpen).toBe(false);
    expect(screen.queryByText('Excluir del balance')).not.toBeInTheDocument();
  });
});
