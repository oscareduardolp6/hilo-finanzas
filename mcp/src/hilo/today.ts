const HOUR = 3_600_000;

/** "Hoy" en el centro de México. El Worker corre en UTC: de noche ya sería mañana.
 *
 *  Con la hora fija, UTC−6, porque ahí ya no hay horario de verano (desde octubre
 *  de 2022). `Intl` con la zona horaria daría lo mismo, pero es lo más caro de un
 *  arranque en frío (ver `money.ts`). El test los compara: si el horario volviera
 *  a cambiar, falla. */
export const todayInMexico = (now: number): string => new Date(now - 6 * HOUR).toISOString().slice(0, 10);
