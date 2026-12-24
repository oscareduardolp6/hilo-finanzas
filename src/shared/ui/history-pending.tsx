/* Lo que se ve donde hace falta el historial completo y todavía no está.

   Existe para que un historial a medias NUNCA se pinte como si fuera todo: ni
   una gráfica incompleta ni un "no hay movimientos". Con conexión dura un
   instante; sin ella, dice qué pasa. */

import { COLORS } from '../design/tokens';
import { HISTORY_FAILED_MESSAGE } from '../domain/errors';

export function HistoryPending({ failed }: { failed: boolean }) {
  return (
    <p role="status" className="text-sm text-center py-10 px-6" style={{ color: COLORS.textMuted }}>
      {failed ? `${HISTORY_FAILED_MESSAGE}. Se reintentará solo.` : 'Cargando…'}
    </p>
  );
}
