/* La fila de un movimiento en una lista. La pintan Inicio y el historial, así
   que vive en `shared/ui`: una feature no importa el `ui/` de otra.

   Compacta a propósito — los detalles de producto (`size`/`brand`/`quantity`)
   NO se muestran aquí, solo al abrir el movimiento. */

import { ArrowRightLeft, Clock, Layers, Receipt, Sparkles, Split } from 'lucide-react';
import { IconFor } from '../design/icons';
import { COLORS } from '../design/tokens';
import { computeTransactionSavings, getBreakdown } from '../domain/breakdown';
import { formatMoney } from '../domain/money';
import { isPending } from '../domain/pending';
import { isFromClaude } from '../domain/source';
import { getSplit, isPaidByOther } from '../domain/split';
import type { Account, Category, InstallmentPlan, Transaction } from '../domain/types';
import { highlightMatch } from './highlight';

export type TransactionRowProps = {
  txn: Transaction;
  accounts: Account[];
  categories: Category[];
  plans?: InstallmentPlan[];
  /** Si viene, se resalta dentro de la descripción y la tienda. */
  query?: string | undefined;
  /** Modo privado: el monto (y su signo) se reemplaza por un placeholder. */
  hideBalances?: boolean;
  onClick: () => void;
};

/** La marca de "tiene desglose": cuántos conceptos y cuánto se ahorró. El
 *  desglose en sí solo se ve al abrir el movimiento. */
function BreakdownBadge({ txn, hideBalances }: { txn: Transaction; hideBalances?: boolean }) {
  const b = getBreakdown(txn);
  if (!b) return null;
  const savings = computeTransactionSavings(txn);
  const n = b.items.length;
  return (
    <div className="flex items-center gap-1.5 mt-1 pl-2" style={{ borderLeft: `2px dashed ${COLORS.textMuted}` }}>
      <Receipt size={12} style={{ color: COLORS.textMuted }} />
      <span className="text-xs font-medium" style={{ color: COLORS.textMuted }}>
        {/* Un ticket con solo un descuento (sin conceptos) también es desglose. */}
        {n > 0 ? `Desglose · ${n} ${n === 1 ? 'concepto' : 'conceptos'}` : 'Desglose'}
      </span>
      {savings > 0 && (
        <span className="text-xs font-medium" style={{ color: COLORS.income }}>· Ahorro {formatMoney(savings, hideBalances)}</span>
      )}
    </div>
  );
}

/** La marca de "es una parte de un ticket dividido": cada pago tiene su fila. */
function SplitBadge({ txn }: { txn: Transaction }) {
  if (!getSplit(txn)) return null;
  return (
    <div className="flex items-center gap-1.5 mt-1 pl-2" style={{ borderLeft: `2px dashed ${COLORS.textMuted}` }}>
      <Split size={12} style={{ color: COLORS.textMuted }} />
      <span className="text-xs font-medium" style={{ color: COLORS.textMuted }}>Pago dividido</span>
    </div>
  );
}

/** La marca de "lo registró Claude", para revisarlo. Va junto a la descripción. */
function SourceMark({ txn }: { txn: Transaction }) {
  if (!isFromClaude(txn)) return null;
  return (
    <span role="img" aria-label="Registrado por Claude" title="Registrado por Claude" className="inline-block align-middle mr-1.5">
      <Sparkles size={12} style={{ color: COLORS.accent }} />
    </span>
  );
}

export function TransactionRow({ txn, accounts, categories, plans, query, hideBalances, onClick }: TransactionRowProps) {
  const accById = (id: string | undefined) => accounts.find(a => a.id === id);

  if (txn.type === 'transfer') {
    const fromAcc = accById(txn.fromAccountId);
    const toAcc = accById(txn.toAccountId);
    // La categoría solo se pinta si la transferencia cuenta como gasto.
    const cat = txn.taggedAsExpense ? categories.find(c => c.id === txn.categoryId) : null;
    const CatIcon = cat ? IconFor(cat.icon) : null;
    const plan = txn.installmentPlanId ? (plans || []).find(p => p.id === txn.installmentPlanId) : null;
    return (
      <button onClick={onClick} className="w-full flex items-start gap-3 py-3 border-b text-left" style={{ borderColor: COLORS.border }}>
        <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ backgroundColor: COLORS.accentSoft }}>
          <ArrowRightLeft size={17} style={{ color: COLORS.accent }} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-medium" style={{ color: COLORS.text }}><SourceMark txn={txn} />{txn.description ? highlightMatch(txn.description, query) : 'Transferencia'}</p>
            <p className="font-mono-custom text-sm font-semibold shrink-0" style={{ color: txn.taggedAsExpense ? COLORS.expense : COLORS.text }}>
              {!hideBalances && txn.taggedAsExpense ? '-' : ''}{formatMoney(txn.amount, hideBalances)}
            </p>
          </div>
          <p className="text-xs mt-0.5 truncate" style={{ color: COLORS.textMuted }}>{fromAcc ? fromAcc.name : '—'} → {toAcc ? toAcc.name : '—'}</p>
          {isPending(txn) && (
            <div className="flex items-center gap-1.5 mt-1.5 pl-2" style={{ borderLeft: `2px dashed ${COLORS.accent}` }}>
              <Clock size={12} style={{ color: COLORS.accent }} />
              <span className="text-xs font-medium" style={{ color: COLORS.accent }}>Por transferir</span>
            </div>
          )}
          {cat && CatIcon && (
            <div className="flex items-center gap-1.5 mt-1.5 pl-2" style={{ borderLeft: `2px dashed ${cat.color}` }}>
              <CatIcon size={12} style={{ color: cat.color }} />
              <span className="text-xs font-medium" style={{ color: cat.color }}>Cuenta como gasto · {cat.name}</span>
            </div>
          )}
          {plan && (
            <div className="flex items-center gap-1.5 mt-1 pl-2" style={{ borderLeft: `2px dashed ${COLORS.accent}` }}>
              <Layers size={12} style={{ color: COLORS.accent }} />
              <span className="text-xs font-medium" style={{ color: COLORS.accent }}>MSI · {plan.description}{plan.store ? ` (${plan.store})` : ''}</span>
            </div>
          )}
          <BreakdownBadge txn={txn} hideBalances={hideBalances} />
          <SplitBadge txn={txn} />
        </div>
      </button>
    );
  }

  const acc = accById(txn.accountId);
  // Quién pagó: la cuenta, o la otra persona (que no es una cuenta de Hilo).
  const payer = txn.type === 'expense' && isPaidByOther(txn) ? `Pagó ${txn.paidBy}` : acc ? acc.name : '';
  const cat = categories.find(c => c.id === txn.categoryId);
  const Icon = IconFor(cat ? cat.icon : null);
  const isExpense = txn.type === 'expense';
  const plan = txn.type === 'expense' && txn.installmentPlanId
    ? (plans || []).find(p => p.id === txn.installmentPlanId)
    : null;
  const store = txn.type === 'expense' ? txn.store : null;
  return (
    <button onClick={onClick} className="w-full flex items-start gap-3 py-3 border-b text-left" style={{ borderColor: COLORS.border }}>
      <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ backgroundColor: (cat ? cat.color : COLORS.textMuted) + '26' }}>
        <Icon size={17} style={{ color: cat ? cat.color : COLORS.textMuted }} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <p className="truncate text-sm font-medium" style={{ color: COLORS.text }}><SourceMark txn={txn} />{txn.description ? highlightMatch(txn.description, query) : (cat ? cat.name : 'Movimiento')}</p>
          <p className="font-mono-custom text-sm font-semibold shrink-0" style={{ color: isExpense ? COLORS.expense : COLORS.income }}>
            {hideBalances ? '' : (isExpense ? '-' : '+')}{formatMoney(txn.amount, hideBalances)}
          </p>
        </div>
        <p className="text-xs mt-0.5 truncate" style={{ color: COLORS.textMuted }}>{cat ? cat.name : ''}{cat && payer ? ' · ' : ''}{payer}{store ? <> · {highlightMatch(store, query)}</> : ''}</p>
        {plan && (
          <div className="flex items-center gap-1.5 mt-1.5 pl-2" style={{ borderLeft: `2px dashed ${COLORS.accent}` }}>
            <Layers size={12} style={{ color: COLORS.accent }} />
            <span className="text-xs font-medium" style={{ color: COLORS.accent }}>MSI · {plan.description}{plan.store ? ` (${plan.store})` : ''}</span>
          </div>
        )}
        <BreakdownBadge txn={txn} hideBalances={hideBalances} />
        <SplitBadge txn={txn} />
      </div>
    </button>
  );
}
