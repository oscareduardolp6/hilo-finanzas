import { describe, expect, it } from 'vitest';
import { decodeFields, encode, encodeFields, fieldPath } from './values';

describe('valores de Firestore', () => {
  it('van y vuelven iguales', () => {
    const record = {
      id: 't', amount: 250.55, entero: 250, cero: 0, negativo: -3, nulo: null, si: true, vacio: '', lista: [1, 'a', { b: null }], mapa: {}, sinLista: [],
      source: { via: 'claude', key: 'ñ"\\' },
    };
    expect(decodeFields(JSON.parse(JSON.stringify(encodeFields(record))))).toEqual(record);
  });

  it('un entero se guarda como entero, igual que el SDK web', () => {
    expect(encode(250)).toEqual({ integerValue: '250' });
    expect(encode(250.5)).toEqual({ doubleValue: 250.5 });
  });

  it('omite los ausentes y rechaza lo que no se puede guardar', () => {
    expect(encodeFields({ a: undefined, b: 1 })).toEqual({ b: { integerValue: '1' } });
    expect(() => encode(NaN)).toThrow();
    expect(() => encode(() => 1)).toThrow();
    expect(() => decodeFields({ x: { referenceValue: 'y' } })).toThrow();
  });

  it('protege los ids raros en la ruta de un campo', () => {
    expect(fieldPath(['transactions', 'txn_1'])).toBe('transactions.txn_1');
    expect(fieldPath(['transactions', 'a.b-c'])).toBe('transactions.`a.b-c`');
    expect(fieldPath(['x', 'a`b\\'])).toBe('x.`a\\`b\\\\`');
  });
});
