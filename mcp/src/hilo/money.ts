/** Lo mismo que `formatMoney` de la app, sin `Intl`, que en Node es caro la primera
 *  vez. En Cloudflare no se notó la diferencia. El test los compara. */
export function money(value: unknown): string {
  const amount = Number(value) || 0;
  const [pesos = '0', cents = '00'] = Math.abs(amount).toFixed(2).split('.');
  const groups: string[] = [];
  for (let end = pesos.length; end > 0; end -= 3) groups.unshift(pesos.slice(Math.max(0, end - 3), end));
  return (amount < 0 ? '-$' : '$') + groups.join(',') + '.' + cents;
}
