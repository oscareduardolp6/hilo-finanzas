/* Componente de RENDERIZADO: cuánto transferir de qué cuenta a cuál, y el botón
   para decir que ya se hizo.

   Lo único local es qué se desmarcó: todo viene elegido, porque lo normal es
   transferir el total de un jalón. */

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { COLORS } from '../../../../shared/design/tokens';
import { formatDateLabel } from '../../../../shared/domain/dates';
import { formatMoney } from '../../../../shared/domain/money';
import type { Account, Category, TransferTransaction } from '../../../../shared/domain/types';
import { EmptyState } from '../../../../shared/ui/empty-state';
import { SheetOverlay } from '../../../../shared/ui/sheet-overlay';
import { sumAmounts } from '../../domain/routes';
import type { PendingRoute } from '../../domain/routes';

export type PendingTransfersModalProps = {
  routes: PendingRoute[];
  accounts: Account[];
  categories: Category[];
  /** Faltan meses viejos por cargar: puede haber más pendientes. */
  incomplete?: boolean;
  hideBalances?: boolean;
  onConsolidate: (ids: string[]) => void;
  onClose: () => void;
  desktop?: boolean;
};

export function PendingTransfersModal({
  routes, accounts, categories, incomplete, hideBalances, onConsolidate, onClose, desktop,
}: PendingTransfersModalProps) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setSkipped((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const accountName = (id: string) => accounts.find(a => a.id === id)?.name ?? '—';

  return (
    <SheetOverlay onClose={onClose} desktop={desktop}>
      <div className="px-5 pt-4 pb-1 flex items-center justify-between">
        <p className="text-lg font-semibold font-display" style={{ color: COLORS.text }}>Por transferir</p>
        <button onClick={onClose} aria-label="Cerrar" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ backgroundColor: COLORS.surfaceAlt }}>
          <X size={15} style={{ color: COLORS.textMuted }} />
        </button>
      </div>
      <div className="px-5 mt-2 pb-6">
        <p className="text-xs leading-relaxed" style={{ color: COLORS.textMuted }}>
          Haz la transferencia en tu banco y márcala aquí. Hasta entonces, estos movimientos no cambian el saldo de tus cuentas.
        </p>
        {incomplete && (
          <p role="status" className="text-xs mt-2" style={{ color: COLORS.textMuted }}>
            Aún se cargan los meses anteriores: puede haber más pendientes.
          </p>
        )}
        {routes.length === 0 && <EmptyState text="No tienes nada por transferir." />}
        {routes.map(route => {
          const title = `${accountName(route.fromAccountId)} → ${accountName(route.toAccountId)}`;
          const chosen = route.transactions.filter(t => !skipped.has(t.id));
          return (
            <section key={route.key} aria-label={title} className="mt-4 rounded-2xl p-4" style={{ backgroundColor: COLORS.surfaceAlt }}>
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-semibold min-w-0" style={{ color: COLORS.text }}>{title}</p>
                <p className="font-mono-custom text-lg font-bold shrink-0" style={{ color: COLORS.text }}>{formatMoney(route.total, hideBalances)}</p>
              </div>
              <div className="mt-2">
                {route.transactions.map(t => (
                  <PendingRow
                    key={t.id}
                    txn={t}
                    category={categories.find(c => c.id === t.categoryId)}
                    checked={!skipped.has(t.id)}
                    hideBalances={hideBalances}
                    onToggle={() => toggle(t.id)}
                  />
                ))}
              </div>
              <button
                disabled={chosen.length === 0}
                onClick={() => onConsolidate(chosen.map(t => t.id))}
                className="w-full mt-3 py-3 rounded-xl font-semibold text-sm disabled:opacity-40"
                style={{ backgroundColor: COLORS.accent, color: COLORS.bg }}
              >
                {chosen.length === 0 ? 'Elige lo que ya transferiste' : `Ya transferí ${formatMoney(sumAmounts(chosen), hideBalances)}`}
              </button>
            </section>
          );
        })}
      </div>
    </SheetOverlay>
  );
}

function PendingRow({ txn, category, checked, hideBalances, onToggle }: {
  txn: TransferTransaction;
  category: Category | undefined;
  checked: boolean;
  hideBalances?: boolean;
  onToggle: () => void;
}) {
  const name = txn.description || txn.store || category?.name || 'Transferencia';
  const detail = [formatDateLabel(txn.date), category?.name, txn.store].filter(x => x && x !== name).join(' · ');
  return (
    <button role="checkbox" aria-checked={checked} onClick={onToggle} className="w-full flex items-center gap-3 py-2 text-left">
      <span
        className="w-5 h-5 rounded-md flex items-center justify-center shrink-0 border"
        style={{ borderColor: checked ? COLORS.accent : COLORS.borderStrong, backgroundColor: checked ? COLORS.accent : 'transparent' }}
      >
        {checked && <Check size={13} style={{ color: COLORS.bg }} />}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium truncate" style={{ color: COLORS.text }}>{name}</span>
        <span className="block text-xs truncate" style={{ color: COLORS.textMuted }}>{detail}</span>
      </span>
      <span className="font-mono-custom text-sm shrink-0" style={{ color: checked ? COLORS.text : COLORS.textFaint }}>{formatMoney(txn.amount, hideBalances)}</span>
    </button>
  );
}
