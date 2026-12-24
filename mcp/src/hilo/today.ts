/** "Hoy" donde vive el usuario. El Worker corre en UTC: de noche ya sería mañana. */
export const todayInMexico = (now: number): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
