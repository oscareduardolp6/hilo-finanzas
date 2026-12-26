/* Qué cuentas trae puestas el borrador en blanco. Sin predeterminadas, el
   contrato de siempre lo cubre `test/unit/helpers.test.js`. */

import { describe, it, expect } from 'vitest';
import type { Account, AccountDefaultRole } from '../../../shared/domain/types';
import { initialFormState } from './form';

const cuenta = (id: string, ...defaultFor: AccountDefaultRole[]): Account => ({
  id, name: id, type: 'debito', color: '#111', initialBalance: 0, defaultFor,
});

const transferencia = (...accounts: Account[]) => {
  const { fromAccountId, toAccountId } = initialFormState('transfer', accounts, []);
  return [fromAccountId, toAccountId];
};

describe('cuentas predeterminadas en el borrador', () => {
  it('el gasto usa la suya; el ingreso sigue con la primera', () => {
    const accounts = [cuenta('ahorro'), cuenta('debito', 'expense')];
    expect(initialFormState('expense', accounts, []).accountId).toBe('debito');
    expect(initialFormState('income', accounts, []).accountId).toBe('ahorro');
  });

  it('la transferencia usa origen y destino', () => {
    expect(transferencia(cuenta('a'), cuenta('b', 'transferTo'), cuenta('c', 'transferFrom'))).toEqual(['c', 'b']);
  });

  it('con solo origen, el destino es la primera cuenta distinta', () => {
    expect(transferencia(cuenta('a', 'transferFrom'), cuenta('b'))).toEqual(['a', 'b']);
    expect(transferencia(cuenta('a'), cuenta('b', 'transferFrom'))).toEqual(['b', 'a']);
  });

  it('con solo destino, el origen es la primera cuenta distinta', () => {
    expect(transferencia(cuenta('a', 'transferTo'), cuenta('b'))).toEqual(['b', 'a']);
  });

  it('dos dispositivos dejaron la misma en ambos lados: no se transfiere a sí misma', () => {
    expect(transferencia(cuenta('a'), cuenta('b', 'transferFrom', 'transferTo'))).toEqual(['b', 'a']);
  });
});
