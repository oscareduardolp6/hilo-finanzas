/* Componente de RENDERIZADO del pago dividido, dentro de `AddTransactionSheet`.

   La fila "Principal" es de solo lectura: es el pago del formulario de siempre
   (su cuenta, o desde → hacia) y se queda con lo que no cubran los pagos extra.
   Cada pago extra es una cuenta o "Otra persona" con su nombre. */

import { useState } from 'react';
import { Plus, Trash2, Wand2 } from 'lucide-react';
import { ACCOUNT_SEARCH_THRESHOLD, COLORS } from '../../../../shared/design/tokens';
import { formatMoney } from '../../../../shared/domain/money';
import { accountNameMatches } from '../../../../shared/domain/search';
import type { Account } from '../../../../shared/domain/types';
import { AccountChipSearch } from '../../../../shared/ui/account-chips';
import type { PaymentDraft } from '../../domain/form';
import type { PaymentSummary, SplitSummary } from '../../domain/split-payment';

/** Cómo se nombra un pago extra en la hoja. */
export function paymentLabel(payment: PaymentDraft, index: number, accounts: Account[]): string {
  const name = payment.kind === 'person'
    ? payment.payerName.trim() || 'Otra persona'
    : accounts.find(a => a.id === payment.accountId)?.name;
  // El principal es el "pago 1": los extra se numeran desde el 2.
  return name || `Pago ${index + 2}`;
}

export type PaymentSplitEditorProps = {
  payments: PaymentDraft[];
  summary: SplitSummary;
  /** La cuenta del pago principal, o "desde → hacia". */
  mainLabel: string;
  accounts: Account[];
  knownPayers: string[];
  hasBreakdown: boolean;
  /** Hay conceptos que repartir. */
  canAllocate: boolean;
  /** Los conceptos ya suman más que el total: lo avisa el editor del desglose. */
  breakdownOverflows: boolean;
  onChange: (next: PaymentDraft[]) => void;
  onAdd: () => void;
  onAutoAllocate: (paymentId: string) => void;
};

const inputStyle = { backgroundColor: COLORS.elevated, color: COLORS.text, border: `1px solid ${COLORS.border}` };
const inputClass = 'w-full px-2.5 py-1.5 rounded-lg text-sm outline-none';
const labelClass = 'text-[10px] font-semibold mb-1 uppercase tracking-wide';

type PaymentCardProps = {
  payment: PaymentDraft;
  summary: PaymentSummary;
  label: string;
  accounts: Account[];
  hasBreakdown: boolean;
  canAllocate: boolean;
  onPatch: (patch: Partial<PaymentDraft>) => void;
  onRemove: () => void;
  onAutoAllocate: () => void;
};

function PaymentCard({
  payment, summary, label, accounts, hasBreakdown, canAllocate, onPatch, onRemove, onAutoAllocate,
}: PaymentCardProps) {
  const [query, setQuery] = useState('');
  const isPerson = payment.kind === 'person';

  return (
    <div role="group" aria-label={`Pago: ${label}`} className="rounded-xl p-3 space-y-2" style={{ backgroundColor: COLORS.surfaceAlt, border: `1px solid ${COLORS.border}` }}>
      {accounts.length > ACCOUNT_SEARCH_THRESHOLD && <AccountChipSearch value={query} onChange={setQuery} />}
      <div className="flex gap-1.5 overflow-x-auto hilo-scroll pb-1">
        <button aria-pressed={isPerson} onClick={() => onPatch({ kind: 'person', accountId: null })} className="shrink-0 px-2.5 py-1 rounded-lg border text-xs font-medium" style={{ borderColor: isPerson ? COLORS.accent : COLORS.border, backgroundColor: isPerson ? COLORS.accentSoft : 'transparent', color: COLORS.text }}>
          Otra persona
        </button>
        {accounts.filter(a => accountNameMatches(a.name, query)).map(a => {
          const isSel = !isPerson && payment.accountId === a.id;
          return (
            <button key={a.id} aria-pressed={isSel} onClick={() => onPatch({ kind: 'account', accountId: a.id })} className="shrink-0 px-2.5 py-1 rounded-lg border text-xs font-medium" style={{ borderColor: isSel ? a.color : COLORS.border, backgroundColor: isSel ? a.color + '22' : 'transparent', color: COLORS.text }}>
              {a.name}
            </button>
          );
        })}
      </div>
      {isPerson && (
        <div>
          <p className={labelClass} style={{ color: COLORS.textMuted }}>¿Quién pagó?</p>
          <input type="text" aria-label="Nombre de quien pagó" list="hilo-known-payers" value={payment.payerName} onChange={e => onPatch({ payerName: e.target.value })} placeholder="Ej. Ana" className={inputClass} style={inputStyle} />
          <p className="text-xs mt-1" style={{ color: COLORS.textFaint }}>Cuenta como gasto, pero no se resta de ninguna cuenta.</p>
        </div>
      )}
      <div className="flex gap-2 items-end">
        <div className="flex-1">
          <p className={labelClass} style={{ color: COLORS.textMuted }}>Cuánto pagó</p>
          <input type="number" inputMode="decimal" aria-label="Monto del pago" value={payment.amount} onChange={e => onPatch({ amount: e.target.value })} placeholder="0.00" className={inputClass} style={inputStyle} />
        </div>
        <button onClick={onRemove} aria-label="Quitar pago" className="px-2.5 py-2 rounded-lg" style={{ backgroundColor: COLORS.expenseSoft, color: COLORS.expense }}>
          <Trash2 size={14} />
        </button>
      </div>
      {hasBreakdown && (
        <>
          <p className="text-xs" style={{ color: summary.isOverAssigned ? COLORS.expense : COLORS.textMuted }}>
            Asignado {formatMoney(summary.assigned)} de {formatMoney(summary.amount)}
            {summary.unassigned > 0 ? ` · Sin asignar ${formatMoney(summary.unassigned)}` : ''}
          </p>
          <button disabled={!canAllocate || summary.amount <= 0} onClick={onAutoAllocate} className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold disabled:opacity-40" style={{ backgroundColor: COLORS.accentSoft, color: COLORS.accent }}>
            <Wand2 size={13} /> Repartir productos
          </button>
        </>
      )}
    </div>
  );
}

export function PaymentSplitEditor({
  payments, summary, mainLabel, accounts, knownPayers, hasBreakdown, canAllocate, breakdownOverflows,
  onChange, onAdd, onAutoAllocate,
}: PaymentSplitEditorProps) {
  const labels = payments.map((p, i) => paymentLabel(p, i, accounts));
  const overAssigned = labels.filter((_, i) => summary.payments[i]?.isOverAssigned);
  const extrasTooBig = summary.mainAmount <= 0 && summary.payments.some(p => p.amount > 0);

  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center gap-2 px-3 py-2 rounded-xl" style={{ border: `1px dashed ${COLORS.border}` }}>
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-medium" style={{ color: COLORS.text }}>Principal</span>
          <span className="block truncate text-xs" style={{ color: COLORS.textMuted }}>{mainLabel}</span>
        </span>
        <span data-testid="main-payment-amount" className="font-mono-custom text-sm" style={{ color: summary.mainAmount > 0 ? COLORS.text : COLORS.expense }}>{formatMoney(summary.mainAmount)}</span>
      </div>

      {payments.map((p, i) => (
        <PaymentCard
          key={p.id}
          payment={p}
          summary={summary.payments[i]!}
          label={labels[i]!}
          accounts={accounts}
          hasBreakdown={hasBreakdown}
          canAllocate={canAllocate}
          onPatch={(patch) => onChange(payments.map(x => (x.id === p.id ? { ...x, ...patch } : x)))}
          onRemove={() => onChange(payments.filter(x => x.id !== p.id))}
          onAutoAllocate={() => onAutoAllocate(p.id)}
        />
      ))}
      <datalist id="hilo-known-payers">
        {knownPayers.map(name => <option key={name} value={name} />)}
      </datalist>

      <button onClick={onAdd} className="w-full flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold border" style={{ borderColor: COLORS.border, borderStyle: 'dashed', color: COLORS.text }}>
        <Plus size={13} /> Agregar pago
      </button>

      {extrasTooBig && (
        <p role="alert" className="text-xs px-1" style={{ color: COLORS.expense }}>
          Los pagos extra tienen que sumar menos que el total: al pago principal no le queda nada.
        </p>
      )}
      {overAssigned.length > 0 && (
        <p role="alert" className="text-xs px-1" style={{ color: COLORS.expense }}>
          Lo asignado a {overAssigned.join(', ')} pasa de su monto. Ajusta el monto o vuelve a repartir.
        </p>
      )}
      {summary.hasOverAssignedItem && (
        <p role="alert" className="text-xs px-1" style={{ color: COLORS.expense }}>
          Un concepto tiene asignado más de lo que cuesta. Vuelve a repartir los productos.
        </p>
      )}
      {summary.isMainOverflow && !breakdownOverflows && !extrasTooBig && !summary.hasOverAssignedItem && (
        <p role="alert" className="text-xs px-1" style={{ color: COLORS.expense }}>
          Faltan conceptos por asignar a los pagos extra: lo que les queda sin asignar no cabe en el pago principal.
        </p>
      )}
    </div>
  );
}
