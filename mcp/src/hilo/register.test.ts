import { describe, expect, it } from 'vitest';
import { formatMoney } from '../../../src/shared/domain/money';
import { money } from './money';
import { parseAmount, parseDate } from './register';
import { todayInMexico } from './today';

describe('hoy en México', () => {
  it('de noche en México todavía no es mañana, aunque en UTC ya lo sea', () => {
    expect(todayInMexico(Date.UTC(2026, 11, 24, 5, 59))).toBe('2026-12-23');
    expect(todayInMexico(Date.UTC(2026, 11, 24, 6, 1))).toBe('2026-12-24');
    expect(todayInMexico(Date.UTC(2027, 0, 1, 3))).toBe('2026-12-31');
  });

  it('coincide con la zona horaria oficial, hora por hora, durante dos años', () => {
    const oficial = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' });
    const inicio = Date.now();
    for (let h = 0; h < 2 * 366 * 24; h += 1) {
      const instante = inicio + h * 3_600_000;
      if (todayInMexico(instante) !== oficial.format(instante)) throw new Error(`Difieren en ${new Date(instante).toISOString()}`);
    }
  });
});

describe('fecha', () => {
  const today = '2026-12-23';
  it('por defecto es hoy', () => expect(parseDate(null, today)).toBe(today));
  it.each(['2026-12-23', '2026-01-31', '2024-02-29'])('acepta %s', (d) => expect(parseDate(d, today)).toBe(d));
  it.each(['2026-12-24', '2027-01-05', '2026-02-30', '2025-02-29', '2026-13-01', '23/12/2026', 'ayer', '', '1999-12-31', '2026-12-23T00:00'])(
    'rechaza "%s"', (d) => expect(() => parseDate(d, today)).toThrow());
});

describe('formato de dinero', () => {
  it.each([0, 0.01, 1.23, 999.99, 1000, 12345.6, 1234567.89, -0.5, -4149.55, -1000000, 0.1 + 0.2, '250', undefined])('%s se ve igual que en la app', (n) => {
    expect(money(n)).toBe(formatMoney(n));
  });
});

describe('monto', () => {
  it.each([250, 0.01, 99.99, 1234567.89, 0.1 + 0.2])('acepta %s', (n) => expect(parseAmount(n)).toBeCloseTo(n, 2));
  it('quita el ruido de punto flotante', () => expect(parseAmount(0.1 + 0.2)).toBe(0.3));
  it.each([0, -5, NaN, Infinity, 10.123, 0.001, 2e9, '250', null, undefined, {}])('rechaza %s', (n) => expect(() => parseAmount(n)).toThrow());
});
