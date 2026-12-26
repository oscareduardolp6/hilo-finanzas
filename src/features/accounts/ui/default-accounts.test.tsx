/* La hoja "Cuentas predeterminadas" por su container. */

import { describe, it, expect } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import type { Account } from '../../../shared/domain/types';
import { renderFeature } from '../../../test/render-feature';
import { DefaultAccountsContainer } from './containers/DefaultAccountsContainer';

const cuenta = (id: string, name: string): Account => ({
  id, name, type: 'debito', color: '#C9A24B', initialBalance: 0,
});
const ahorro = cuenta('ahorro', 'Ahorro');
const debito = cuenta('debito', 'Débito');

async function abrir(accounts: Account[] = [ahorro, debito], desktop = false) {
  const rendered = await renderFeature(<DefaultAccountsContainer desktop={desktop} />, { state: { accounts } });
  expect(screen.queryByText('Cuentas predeterminadas')).not.toBeInTheDocument();
  act(() => rendered.store.getState().setDefaultAccountsModalOpen(true));
  await screen.findByText('Cuentas predeterminadas');
  return rendered;
}

const bloque = (name: string) => within(screen.getByRole('group', { name }));

describe('hoja de cuentas predeterminadas', () => {
  it('elige la cuenta de gastos y la quita', async () => {
    const { user, store } = await abrir();
    const gastos = bloque('Gastos');
    expect(gastos.getByText('Sin elegir')).toBeInTheDocument();

    await user.click(gastos.getByRole('button', { name: 'Débito' }));
    expect(gastos.getByRole('button', { name: 'Débito' })).toHaveAttribute('aria-pressed', 'true');
    expect(store.getState().accounts.map(a => a.defaultFor)).toEqual([undefined, ['expense']]);

    await user.click(gastos.getByRole('button', { name: 'Quitar' }));
    expect(gastos.getByText('Sin elegir')).toBeInTheDocument();
    expect(store.getState().accounts[1]!.defaultFor).toEqual([]);
  });

  it('el destino no ofrece la cuenta de origen, y elegirla como origen lo vacía', async () => {
    const { user } = await abrir();
    const hacia = bloque('Transferencias: hacia');

    await user.click(hacia.getByRole('button', { name: 'Débito' }));
    await user.click(bloque('Transferencias: desde').getByRole('button', { name: 'Débito' }));

    expect(hacia.queryByRole('button', { name: 'Débito' })).not.toBeInTheDocument();
    expect(hacia.getByText('Sin elegir')).toBeInTheDocument();
  });

  it('sin cuentas lo dice en vez de pintar bloques vacíos', async () => {
    await abrir([]);
    expect(screen.getByText(/Aún no tienes cuentas/)).toBeInTheDocument();
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  it('se cierra con su botón, también en escritorio', async () => {
    const { user, store } = await abrir(undefined, true);
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(store.getState().defaultAccountsModalOpen).toBe(false);
  });
});
