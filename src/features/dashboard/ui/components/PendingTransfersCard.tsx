/* El recordatorio de Inicio: cuánto falta transferir en total. Solo existe si
   hay algo pendiente, y no depende del mes que se esté viendo. */

import { ArrowRightLeft, ChevronRight } from 'lucide-react';
import { COLORS } from '../../../../shared/design/tokens';
import { formatMoney } from '../../../../shared/domain/money';

export type PendingSummary = { total: number; count: number };

export type PendingTransfersCardProps = {
  summary: PendingSummary;
  onOpen: () => void;
  hideBalances?: boolean;
};

export function PendingTransfersCard({ summary: { total, count }, onOpen, hideBalances }: PendingTransfersCardProps) {
  if (count === 0) return null;
  return (
    <button onClick={onOpen} className="w-full flex items-center gap-3 rounded-2xl p-4 text-left" style={{ backgroundColor: COLORS.accentSoft, border: `1px solid ${COLORS.accent}` }}>
      <ArrowRightLeft size={18} className="shrink-0" style={{ color: COLORS.accent }} />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold" style={{ color: COLORS.text }}>Por transferir</span>
        <span className="block text-xs" style={{ color: COLORS.textMuted }}>{count === 1 ? '1 movimiento' : `${count} movimientos`}</span>
      </span>
      <span className="font-mono-custom font-semibold shrink-0" style={{ color: COLORS.text }}>{formatMoney(total, hideBalances)}</span>
      <ChevronRight size={16} className="shrink-0" style={{ color: COLORS.textMuted }} />
    </button>
  );
}
