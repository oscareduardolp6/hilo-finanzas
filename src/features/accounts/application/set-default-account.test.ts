/* Elegir la cuenta predeterminada, corrido con `Deps` inyectadas. */

import { describe, it, expect } from 'vitest';
import { createDeps } from '../../../app/dependencies';
import { runRIO } from '../../../app/run';
import type { Account, AccountDefaultRole } from '../../../shared/domain/types';
import { setDefaultAccount } from './set-default-account';

const AHORA = 1_700_000_000_000;
const deps = createDeps({ clock: () => AHORA });

const cuenta = (id: string, defaultFor?: AccountDefaultRole[]): Account => ({
  id, name: id, type: 'debito', color: '#111', initialBalance: 0, updatedAt: 1, ...(defaultFor ? { defaultFor } : {}),
});

describe('setDefaultAccount', () => {
  it('marca la cuenta, sella `updatedAt` y deja intactas las demás', () => {
    const ahorro = cuenta('ahorro');
    const result = runRIO(setDefaultAccount([ahorro, cuenta('debito')], 'expense', 'debito'), deps);

    expect(result[0]).toBe(ahorro);
    expect(result[1]).toEqual({ ...cuenta('debito'), defaultFor: ['expense'], updatedAt: AHORA });
  });

  it('hay una por uso: marcar otra desmarca a la anterior, sin tocar sus otros usos', () => {
    const result = runRIO(
      setDefaultAccount([cuenta('a', ['expense', 'transferFrom']), cuenta('b')], 'expense', 'b'), deps,
    );
    expect(result.map(a => a.defaultFor)).toEqual([['transferFrom'], ['expense']]);
  });

  it('origen y destino no pueden ser la misma: elegirla en un lado la quita del otro', () => {
    const origen = runRIO(setDefaultAccount([cuenta('a', ['expense', 'transferTo'])], 'transferFrom', 'a'), deps);
    expect(origen[0]!.defaultFor).toEqual(['expense', 'transferFrom']);

    const destino = runRIO(setDefaultAccount(origen, 'transferTo', 'a'), deps);
    expect(destino[0]!.defaultFor).toEqual(['expense', 'transferTo']);
  });

  it('`null` la quita, y deja la lista vacía explícita', () => {
    const result = runRIO(setDefaultAccount([cuenta('a', ['expense'])], 'expense', null), deps);
    expect(result[0]!.defaultFor).toEqual([]);
  });

  it('volver a elegir la misma no cambia nada (ni se vuelve a guardar)', () => {
    const a = cuenta('a', ['expense', 'transferFrom']);
    expect(runRIO(setDefaultAccount([a], 'expense', 'a'), deps)[0]).toBe(a);
  });
});
