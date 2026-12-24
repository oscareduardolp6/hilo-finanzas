/* La hoja "Por transferir" y su tarjeta en Inicio, sin montar `<App/>`. */

import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import type { Account, Category, Transaction } from '../../../shared/domain/types';
import { AHORA, renderFeature } from '../../../test/render-feature';
import { HomeContainer } from '../../dashboard/ui/containers/HomeContainer';
import { PendingTransfersContainer } from './containers/PendingTransfersContainer';

const cuenta = (id: string, name: string): Account => ({ id, name, type: 'debito', color: '#3F9C8B', initialBalance: 1000 });
const cine: Category = { id: 'cine', name: 'Cine', icon: 'Film', color: '#3F9C8B', type: 'expense' };

const compra = (id: string, amount: number, extra: object = {}) => ({
  id, type: 'transfer', date: '2026-01-15', amount, description: id, fromAccountId: 'ap', toAccountId: 'mp',
  taggedAsExpense: true, categoryId: 'cine', pending: true, createdAt: 1, updatedAt: 1, ...extra,
}) as Transaction;

const state = {
  accounts: [cuenta('ap', 'Apartado'), cuenta('mp', 'Mercado Pago')],
  categories: [cine],
  transactions: [compra('Palomitas', 200), compra('Agua', 20), compra('Dulces', 20.5)],
};

describe.each([['móvil', false], ['escritorio', true]])('Inicio en %s', (_nombre, desktop) => {
  it('avisa cuánto falta transferir, aunque sea de otro mes, y abre la hoja', async () => {
    const { user, store } = await renderFeature(<HomeContainer desktop={desktop} />, { state });

    const tarjeta = screen.getByRole('button', { name: /Por transferir/ });
    expect(tarjeta).toHaveTextContent('3 movimientos');
    expect(tarjeta).toHaveTextContent('$240.50');
    await user.click(tarjeta);
    expect(store.getState().pendingModalOpen).toBe(true);
  });

  it('sin pendientes no aparece', async () => {
    await renderFeature(<HomeContainer desktop={desktop} />, { state: { ...state, transactions: [compra('Agua', 20, { pending: false })] } });
    expect(screen.queryByRole('button', { name: /Por transferir/ })).not.toBeInTheDocument();
  });
});

describe('la hoja', () => {
  async function abrir(extra: object = {}) {
    const ctx = await renderFeature(<PendingTransfersContainer />, { state: { ...state, ...extra } });
    ctx.store.getState().setPendingModalOpen(true);
    await screen.findByText('Por transferir');
    return ctx;
  }

  it('desmarcar ajusta el botón; al confirmar solo consolida lo elegido', async () => {
    const { user, store } = await abrir();
    const ruta = screen.getByRole('region', { name: 'Apartado → Mercado Pago' });
    expect(within(ruta).getByRole('button', { name: /Ya transferí/ })).toHaveTextContent('$240.50');

    await user.click(within(ruta).getByRole('checkbox', { name: /Agua/ }));
    expect(within(ruta).getByRole('checkbox', { name: /Agua/ })).toHaveAttribute('aria-checked', 'false');
    await user.click(within(ruta).getByRole('button', { name: 'Ya transferí $220.50' }));

    expect(store.getState().transactions.map((t) => [t.id, 'pending' in t && t.pending, t.updatedAt])).toEqual([
      ['Palomitas', false, AHORA], ['Agua', true, 1], ['Dulces', false, AHORA],
    ]);
    expect(store.getState().toast).toBe('2 movimientos consolidados');
    // Lo que sigue pendiente se queda desmarcado: no se consolida sin querer.
    expect(screen.getByRole('button', { name: 'Elige lo que ya transferiste' })).toBeDisabled();
  });

  it('cada ruta se consolida por separado', async () => {
    const { user, store } = await abrir({ transactions: [compra('Ida', 10), compra('Vuelta', 5, { fromAccountId: 'mp', toAccountId: 'ap' })] });

    await user.click(screen.getByRole('button', { name: 'Ya transferí $5.00' }));

    expect(store.getState().transactions).toMatchObject([{ id: 'Ida', pending: true }, { id: 'Vuelta', pending: false }]);
    expect(screen.queryByRole('region', { name: 'Mercado Pago → Apartado' })).not.toBeInTheDocument();
  });

  it('avisa si el historial sigue cargando, y oculta los montos en modo privado', async () => {
    const { store } = await abrir();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    store.setState({ historyReady: false, hideBalances: true });

    expect(await screen.findByRole('status')).toHaveTextContent('puede haber más pendientes');
    expect(screen.queryByText(/240|200/)).not.toBeInTheDocument();
  });

  it('sin nada pendiente lo dice', async () => {
    await abrir({ transactions: [] });
    expect(screen.getByText('No tienes nada por transferir.')).toBeInTheDocument();
  });
});
