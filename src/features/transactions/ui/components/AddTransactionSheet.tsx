/* Componente de RENDERIZADO del alta/edición de movimiento. Es la pantalla más
   cargada de Hilo: tres tipos de movimiento en un solo formulario.

   El borrador (`form`) sube por props junto a `setForm` en vez de vivir en un
   `useState` local, porque `openEditSheet` lo siembra desde fuera con el
   movimiento que se está editando. Lo que sí es local es lo que no sobrevive al
   cierre: la confirmación de borrado, los dos buscadores de cuenta y
   `expenseMode` (el toggle "esto es un pago de MSI"), que se deriva del
   borrador pero el usuario puede cambiar sin tocarlo. */

import { useEffect, useMemo, useState } from 'react';
import { Clock, Layers, Link2, Receipt, Split, Trash2, X } from 'lucide-react';
import { ACCOUNT_SEARCH_THRESHOLD, COLORS } from '../../../../shared/design/tokens';
import { accountNameMatches } from '../../../../shared/domain/search';
import type {
  Account, BenefitProgram, Category, ExpenseTransaction, InstallmentPlan, NewBenefitProgram, NewCategory,
  NewInstallmentPlan, PlanProgress, TransactionType,
} from '../../../../shared/domain/types';
import { formatMoney } from '../../../../shared/domain/money';
import { AccountChipSearch } from '../../../../shared/ui/account-chips';
import { BenefitProgramPicker } from '../../../../shared/ui/benefit-program-picker';
import { CategoryPicker } from '../../../../shared/ui/category-picker';
import { DateInput } from '../../../../shared/ui/date-input';
import { InstallmentPlanPicker } from '../../../../shared/ui/installment-plan-picker';
import { SheetOverlay } from '../../../../shared/ui/sheet-overlay';
import { StoreInput } from '../../../../shared/ui/store-input';
import { withDefaultFirst } from '../../../accounts/domain/default-accounts';
import type { BreakdownLineKind } from '../../application/breakdown-lines';
import { computeBreakdownSummary, emptyBreakdownDraft } from '../../domain/breakdown';
import type { BreakdownDraft } from '../../domain/breakdown';
import type { TransactionFormDraft } from '../../domain/form';
import { assignItem, computeSplitSummary, findRemovedExtras, prunePayments } from '../../domain/split-payment';
import { BreakdownEditor } from './BreakdownEditor';
import { paymentLabel, PaymentSplitEditor } from './PaymentSplitEditor';

type FormUpdater = (f: TransactionFormDraft) => TransactionFormDraft;

export type AddTransactionSheetProps = {
  formType: TransactionType;
  editingId: string | null;
  form: TransactionFormDraft | null;
  setForm: (next: FormUpdater) => void;
  accounts: Account[];
  categories: Category[];
  plans: InstallmentPlan[];
  planProgress: Record<string, PlanProgress>;
  benefitPrograms: BenefitProgram[];
  knownStores: string[];
  /** Nombres de quienes ya pagaron algo, como sugerencias. */
  knownPayers: string[];
  /** Pagos extra ya guardados del ticket que se edita: borrar el movimiento se
   *  los lleva, y guardar sin alguno lo elimina (se avisa antes). */
  savedExtras: ExpenseTransaction[];
  onClose: () => void;
  onSave: (form: TransactionFormDraft) => void;
  onDelete: (id: string) => void;
  onSwitchType: (type: TransactionType) => void;
  onCreateCategory: (category: NewCategory) => Category;
  onCreatePlan: (plan: NewInstallmentPlan) => InstallmentPlan;
  onCreateBenefitProgram: (program: NewBenefitProgram) => BenefitProgram;
  /** Agrega un concepto o un descuento al desglose (el id lo pone el store). */
  onAddBreakdownLine: (kind: BreakdownLineKind) => void;
  /** Agrega un pago extra (el id lo pone el store). */
  onAddPayment: () => void;
  /** Reparte los productos del desglose a un pago extra. */
  onAutoAllocatePayment: (paymentId: string) => void;
  desktop?: boolean;
  /** Modo privado: los montos que muestra `InstallmentPlanPicker` se ocultan. */
  hideBalances?: boolean;
};

const TYPE_META: Record<TransactionType, { label: string; color: string }> = {
  expense: { label: 'Gasto', color: COLORS.expense },
  income: { label: 'Ingreso', color: COLORS.income },
  transfer: { label: 'Transferencia', color: COLORS.accent },
};

const TYPES: TransactionType[] = ['expense', 'income', 'transfer'];

/** Cambia el desglose y suelta lo que los pagos tenían asignado de conceptos que
 *  ya no existen. */
const withBreakdown = (f: TransactionFormDraft, breakdown: BreakdownDraft | null): TransactionFormDraft => ({
  ...f,
  breakdown,
  ...(f.payments ? { payments: prunePayments(f.payments, breakdown) } : {}),
});

export function AddTransactionSheet({
  formType, editingId, form, setForm, accounts, categories, plans, planProgress, benefitPrograms, knownStores,
  knownPayers, savedExtras,
  onClose, onSave, onDelete, onSwitchType, onCreateCategory, onCreatePlan, onCreateBenefitProgram, onAddBreakdownLine,
  onAddPayment, onAutoAllocatePayment, desktop, hideBalances,
}: AddTransactionSheetProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmRemoval, setConfirmRemoval] = useState(false);
  const [fromAccQuery, setFromAccQuery] = useState('');
  const [toAccQuery, setToAccQuery] = useState('');
  const [expenseMode, setExpenseMode] = useState(form && form.installmentPlanId ? 'msi' : 'single');
  // Al cambiar de pestaña el modo se re-deriva del borrador; dentro de la misma
  // pestaña lo manda el usuario.
  useEffect(() => {
    setExpenseMode(form && form.installmentPlanId ? 'msi' : 'single');
  }, [formType]);

  // El desglose solo aplica a un gasto suelto (simple o transferencia marcada
  // como gasto), nunca a un abono de MSI: el detalle de ésa es del plan.
  const breakdownAllowed = !!form && expenseMode !== 'msi' &&
    (formType === 'expense' || (formType === 'transfer' && !!form.taggedAsExpense));
  const breakdown = breakdownAllowed && form ? form.breakdown ?? null : null;
  const breakdownSummary = breakdown
    ? computeBreakdownSummary(parseFloat(form?.amount ?? '') || 0, breakdown)
    : null;
  // El pago dividido aplica en los mismos casos que el desglose.
  const payments = breakdownAllowed && form ? form.payments ?? null : null;
  const splitSummary = payments
    ? computeSplitSummary(parseFloat(form?.amount ?? '') || 0, breakdown, payments)
    : null;

  const isValid = useMemo(() => {
    if (!form) return false;
    const amt = parseFloat(form.amount);
    if (!amt || amt <= 0) return false;
    if (breakdown && breakdownSummary) {
      // Cada concepto y cada descuento necesitan monto, y el total tiene que
      // alcanzar para todos: "sin especificar" no puede quedar negativo.
      if (breakdown.items.some(i => !(parseFloat(i.amount) > 0))) return false;
      if (breakdown.discounts.some(d => !(parseFloat(d.amount) > 0))) return false;
      if (!breakdownSummary.isBalanced) return false;
    }
    if (splitSummary && !splitSummary.isValid) return false;
    if (formType === 'transfer') {
      // Transferir a la misma cuenta no movería nada.
      if (!form.fromAccountId || !form.toAccountId || form.fromAccountId === form.toAccountId) return false;
      if (form.taggedAsExpense) {
        if (expenseMode === 'msi') {
          if (!form.installmentPlanId) return false;
        } else if (!form.categoryId) {
          return false;
        }
      }
      return true;
    }
    if (formType === 'expense' && expenseMode === 'msi' && !form.installmentPlanId) return false;
    if (!form.accountId || !form.categoryId) return false;
    return true;
  }, [form, formType, expenseMode, breakdown, breakdownSummary, splitSummary]);

  if (!form) return null;

  const expenseCats = categories.filter(c => c.type === 'expense');
  const incomeCats = categories.filter(c => c.type === 'income');
  const catList = formType === 'income' ? incomeCats : expenseCats;

  function handleNewCategory(cat: NewCategory): Category {
    const created = onCreateCategory(cat);
    setForm(f => ({ ...f, categoryId: created.id }));
    return created;
  }

  function handleNewPlan(input: NewInstallmentPlan): InstallmentPlan {
    const created = onCreatePlan(input);
    setForm(f => ({
      ...f,
      installmentPlanId: created.id,
      categoryId: created.categoryId,
      description: f.description || created.description,
    }));
    return created;
  }

  /** Elegir un plan hereda su categoría y, si no hay, su descripción. */
  const selectPlan = (id: string) => {
    const p = plans.find(x => x.id === id);
    setForm(f => ({
      ...f,
      installmentPlanId: id,
      categoryId: p ? p.categoryId : f.categoryId,
      description: f.description || (p ? p.description : f.description),
    }));
  };

  // La predeterminada va al frente: la fila se desplaza, y elegida pero fuera de
  // vista no ahorraría nada.
  const fromAccounts = formType === 'income' ? accounts : withDefaultFirst(accounts, formType === 'transfer' ? 'transferFrom' : 'expense');
  const toAccounts = withDefaultFirst(accounts, 'transferTo');
  const toOptions = toAccounts.filter(a => a.id !== form.fromAccountId);
  const accountName = (id: string | undefined) => accounts.find(a => a.id === id)?.name ?? '—';
  // Guardar así borraría estos movimientos ya guardados: se confirma antes.
  const removedExtras = findRemovedExtras(savedExtras, formType, form);

  return (
    <SheetOverlay onClose={onClose} desktop={desktop}>
      <div className="px-5 pt-4 pb-1 flex items-center justify-between">
        <p className="text-lg font-semibold font-display" style={{ color: COLORS.text }}>
          {editingId ? `Editar ${TYPE_META[formType].label.toLowerCase()}` : 'Nuevo movimiento'}
        </p>
        <button onClick={onClose} className="w-8 h-8 rounded-full flex items-center justify-center" style={{ backgroundColor: COLORS.surfaceAlt }}>
          <X size={15} style={{ color: COLORS.textMuted }} />
        </button>
      </div>

      {!editingId && (
        <div className="flex gap-2 p-1 rounded-2xl mx-5 mt-3" style={{ backgroundColor: COLORS.surfaceAlt }}>
          {TYPES.map(t => (
            <button key={t} onClick={() => onSwitchType(t)} className="flex-1 py-2 rounded-xl text-sm font-semibold transition-colors" style={{ backgroundColor: formType === t ? TYPE_META[t].color : 'transparent', color: formType === t ? COLORS.bg : COLORS.textMuted }}>
              {TYPE_META[t].label}
            </button>
          ))}
        </div>
      )}

      <div className="px-5 mt-5 flex items-center justify-center gap-1">
        <span className="font-mono-custom text-2xl" style={{ color: COLORS.textMuted }}>$</span>
        <input
          type="number"
          inputMode="decimal"
          placeholder="0.00"
          value={form.amount}
          onChange={e => setForm(f => ({ ...f, amount: e.target.value }))}
          className="bg-transparent outline-none font-mono-custom text-4xl font-bold text-center w-40"
          style={{ color: COLORS.text }}
          autoFocus
        />
      </div>
      <p className="text-center text-xs mb-1" style={{ color: COLORS.textFaint }}>MXN</p>

      {formType !== 'transfer' && (
        <div className="px-5 mt-4">
          <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Categoría</p>
          <CategoryPicker categories={catList} type={formType} selectedId={form.categoryId} onSelect={(id) => setForm(f => ({ ...f, categoryId: id }))} onCreate={handleNewCategory} />
        </div>
      )}

      <div className="px-5 mt-4">
        <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>{formType === 'transfer' ? 'Desde' : 'Cuenta'}</p>
        {accounts.length > ACCOUNT_SEARCH_THRESHOLD && <AccountChipSearch value={fromAccQuery} onChange={setFromAccQuery} />}
        <div className="flex gap-2 overflow-x-auto hilo-scroll pb-1">
          {fromAccounts.filter(a => accountNameMatches(a.name, fromAccQuery)).map(a => {
            const selId = formType === 'transfer' ? form.fromAccountId : form.accountId;
            const isSel = selId === a.id;
            return (
              <button
                key={a.id}
                onClick={() => formType === 'transfer'
                  // Elegir origen igual al destino empuja el destino a otra cuenta.
                  ? setForm(f => ({ ...f, fromAccountId: a.id, toAccountId: f.toAccountId === a.id ? (toAccounts.find(x => x.id !== a.id)?.id ?? '') : f.toAccountId }))
                  : setForm(f => ({ ...f, accountId: a.id }))
                }
                className="shrink-0 px-3 py-2 rounded-xl border text-sm font-medium"
                style={{ borderColor: isSel ? a.color : COLORS.border, backgroundColor: isSel ? a.color + '22' : 'transparent', color: COLORS.text }}
              >
                {a.name}
              </button>
            );
          })}
        </div>
      </div>

      {formType === 'transfer' && (
        <div className="px-5 mt-4">
          <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Hacia</p>
          {toOptions.length === 0 ? (
            <p className="text-xs" style={{ color: COLORS.textFaint }}>Necesitas al menos otra cuenta para transferir. Agrega una en la pestaña Cuentas.</p>
          ) : (
            <>
              {toOptions.length > ACCOUNT_SEARCH_THRESHOLD && <AccountChipSearch value={toAccQuery} onChange={setToAccQuery} />}
              <div className="flex gap-2 overflow-x-auto hilo-scroll pb-1">
                {toOptions.filter(a => accountNameMatches(a.name, toAccQuery)).map(a => {
                  const isSel = form.toAccountId === a.id;
                  return (
                    <button key={a.id} onClick={() => setForm(f => ({ ...f, toAccountId: a.id }))} className="shrink-0 px-3 py-2 rounded-xl border text-sm font-medium" style={{ borderColor: isSel ? a.color : COLORS.border, backgroundColor: isSel ? a.color + '22' : 'transparent', color: COLORS.text }}>
                      {a.name}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {formType === 'expense' && (
        <div className="px-5 mt-5">
          <button onClick={() => { const next = expenseMode === 'msi' ? 'single' : 'msi'; setExpenseMode(next); if (next === 'single') setForm(f => ({ ...f, installmentPlanId: null })); else setForm(f => ({ ...f, breakdown: null, payments: null })); }} className="w-full flex items-center justify-between p-3 rounded-xl" style={{ backgroundColor: COLORS.surfaceAlt }}>
            <div className="flex items-center gap-2">
              <Layers size={16} style={{ color: COLORS.accent }} />
              <span className="text-sm font-medium" style={{ color: COLORS.text }}>Vincular a un plan de MSI</span>
            </div>
            <div className="w-10 h-6 rounded-full relative transition-colors" style={{ backgroundColor: expenseMode === 'msi' ? COLORS.accent : COLORS.border }}>
              <div className="w-5 h-5 rounded-full absolute top-0.5 transition-all" style={{ backgroundColor: COLORS.bg, left: expenseMode === 'msi' ? 18 : 2 }} />
            </div>
          </button>
          {expenseMode === 'msi' && (
            <div className="mt-3">
              <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>¿A qué plan de MSI pertenece este pago?</p>
              <InstallmentPlanPicker
                plans={plans}
                progress={planProgress}
                selectedId={form.installmentPlanId}
                onSelect={selectPlan}
                onCreate={handleNewPlan}
                categories={expenseCats}
                knownStores={knownStores}
                onCreateCategory={handleNewCategory}
                hideBalances={hideBalances}
              />
            </div>
          )}
        </div>
      )}

      {formType === 'transfer' && (
        <div className="px-5 mt-5">
          <button onClick={() => setForm(f => ({ ...f, taggedAsExpense: !f.taggedAsExpense }))} className="w-full flex items-center justify-between p-3 rounded-xl" style={{ backgroundColor: COLORS.surfaceAlt }}>
            <div className="flex items-center gap-2">
              <Link2 size={16} style={{ color: COLORS.accent }} />
              <span className="text-sm font-medium" style={{ color: COLORS.text }}>Marcar como gasto</span>
            </div>
            <div className="w-10 h-6 rounded-full relative transition-colors" style={{ backgroundColor: form.taggedAsExpense ? COLORS.accent : COLORS.border }}>
              <div className="w-5 h-5 rounded-full absolute top-0.5 transition-all" style={{ backgroundColor: COLORS.bg, left: form.taggedAsExpense ? 18 : 2 }} />
            </div>
          </button>
          <p className="text-xs mt-2 px-1" style={{ color: COLORS.textFaint }}>
            Actívalo si esta transferencia paga algo que ya compraste a crédito (como tu TDC) y quieres que cuente como gasto en tus reportes por categoría, aunque el dinero técnicamente siga siendo tuyo.
          </p>
          {form.taggedAsExpense && (
            <div className="mt-3">
              <div className="flex gap-2 p-1 rounded-xl mb-3" style={{ backgroundColor: COLORS.elevated }}>
                <button onClick={() => { setExpenseMode('single'); setForm(f => ({ ...f, installmentPlanId: null })); }} className="flex-1 py-1.5 rounded-lg text-xs font-semibold" style={{ backgroundColor: expenseMode === 'single' ? COLORS.accent : 'transparent', color: expenseMode === 'single' ? COLORS.bg : COLORS.textMuted }}>
                  Gasto único
                </button>
                <button onClick={() => { setExpenseMode('msi'); setForm(f => ({ ...f, breakdown: null, payments: null })); }} className="flex-1 py-1.5 rounded-lg text-xs font-semibold" style={{ backgroundColor: expenseMode === 'msi' ? COLORS.accent : 'transparent', color: expenseMode === 'msi' ? COLORS.bg : COLORS.textMuted }}>
                  Pago de MSI
                </button>
              </div>

              {expenseMode === 'single' ? (
                <>
                  <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>¿A qué categoría de gasto pertenece?</p>
                  <CategoryPicker categories={expenseCats} type="expense" selectedId={form.categoryId} onSelect={(id) => setForm(f => ({ ...f, categoryId: id }))} onCreate={handleNewCategory} />
                </>
              ) : (
                <>
                  <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>¿A qué plan de MSI pertenece este pago?</p>
                  <InstallmentPlanPicker
                    plans={plans}
                    progress={planProgress}
                    selectedId={form.installmentPlanId}
                    onSelect={selectPlan}
                    onCreate={handleNewPlan}
                    categories={expenseCats}
                    knownStores={knownStores}
                    onCreateCategory={handleNewCategory}
                    hideBalances={hideBalances}
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}

      {formType === 'transfer' && (
        <div className="px-5 mt-5">
          <button role="switch" aria-checked={!!form.pending} onClick={() => setForm(f => ({ ...f, pending: !f.pending }))} className="w-full flex items-center justify-between p-3 rounded-xl" style={{ backgroundColor: COLORS.surfaceAlt }}>
            <div className="flex items-center gap-2">
              <Clock size={16} style={{ color: COLORS.accent }} />
              <span className="text-sm font-medium" style={{ color: COLORS.text }}>Aún no la hago</span>
            </div>
            <div className="w-10 h-6 rounded-full relative transition-colors" style={{ backgroundColor: form.pending ? COLORS.accent : COLORS.border }}>
              <div className="w-5 h-5 rounded-full absolute top-0.5 transition-all" style={{ backgroundColor: COLORS.bg, left: form.pending ? 18 : 2 }} />
            </div>
          </button>
          <p className="text-xs mt-2 px-1" style={{ color: COLORS.textFaint }}>
            Queda en "Por transferir" y no cambia el saldo de tus cuentas hasta que la marques como hecha.
          </p>
        </div>
      )}

      {breakdownAllowed && (
        <div className="px-5 mt-5">
          <button onClick={() => setForm(f => withBreakdown(f, f.breakdown ? null : emptyBreakdownDraft()))} className="w-full flex items-center justify-between p-3 rounded-xl" style={{ backgroundColor: COLORS.surfaceAlt }}>
            <div className="flex items-center gap-2">
              <Receipt size={16} style={{ color: COLORS.accent }} />
              <span className="text-sm font-medium" style={{ color: COLORS.text }}>Desglosar ticket</span>
            </div>
            <div className="w-10 h-6 rounded-full relative transition-colors" style={{ backgroundColor: breakdown ? COLORS.accent : COLORS.border }}>
              <div className="w-5 h-5 rounded-full absolute top-0.5 transition-all" style={{ backgroundColor: COLORS.bg, left: breakdown ? 18 : 2 }} />
            </div>
          </button>
          {breakdown && breakdownSummary ? (
            <BreakdownEditor
              breakdown={breakdown}
              summary={breakdownSummary}
              parentCategory={expenseCats.find(c => c.id === form.categoryId)}
              expenseCategories={expenseCats}
              benefitPrograms={benefitPrograms}
              accounts={accounts}
              onChange={(next) => setForm(f => withBreakdown(f, next))}
              payments={payments?.map((p, i) => ({ ...p, label: paymentLabel(p, i, accounts) }))}
              onAssignItem={(itemId, paymentId) => setForm(f => (f.payments ? { ...f, payments: assignItem(f.payments, itemId, paymentId) } : f))}
              onAddItem={() => onAddBreakdownLine('item')}
              onAddDiscount={() => onAddBreakdownLine('discount')}
              onCreateBenefitProgram={onCreateBenefitProgram}
            />
          ) : (
            <p className="text-xs mt-2 px-1" style={{ color: COLORS.textFaint }}>
              Reparte el total entre conceptos (cada uno con su categoría) y registra descuentos como ahorro. Lo que no desgloses queda como "Sin especificar".
            </p>
          )}
        </div>
      )}

      {breakdownAllowed && (
        <div className="px-5 mt-5">
          <button onClick={() => (payments ? setForm(f => ({ ...f, payments: null })) : onAddPayment())} className="w-full flex items-center justify-between p-3 rounded-xl" style={{ backgroundColor: COLORS.surfaceAlt }}>
            <div className="flex items-center gap-2">
              <Split size={16} style={{ color: COLORS.accent }} />
              <span className="text-sm font-medium" style={{ color: COLORS.text }}>Dividir el pago</span>
            </div>
            <div className="w-10 h-6 rounded-full relative transition-colors" style={{ backgroundColor: payments ? COLORS.accent : COLORS.border }}>
              <div className="w-5 h-5 rounded-full absolute top-0.5 transition-all" style={{ backgroundColor: COLORS.bg, left: payments ? 18 : 2 }} />
            </div>
          </button>
          {payments && splitSummary ? (
            <PaymentSplitEditor
              payments={payments}
              summary={splitSummary}
              mainLabel={formType === 'transfer'
                ? `${accountName(form.fromAccountId)} → ${accountName(form.toAccountId)}`
                : accountName(form.accountId)}
              accounts={accounts}
              knownPayers={knownPayers}
              hasBreakdown={!!breakdown}
              canAllocate={!!breakdown && breakdown.items.length > 0}
              breakdownOverflows={breakdownSummary ? !breakdownSummary.isBalanced : false}
              onChange={(next) => setForm(f => ({ ...f, payments: next }))}
              onAdd={onAddPayment}
              onAutoAllocate={onAutoAllocatePayment}
            />
          ) : (
            <p className="text-xs mt-2 px-1" style={{ color: COLORS.textFaint }}>
              Para un ticket que se paga con varias cosas (vales, tarjeta, otra persona). Cada cuenta solo pierde lo que pagó.
            </p>
          )}
        </div>
      )}

      <div className="px-5 mt-5 space-y-3">
        <div>
          <p className="text-xs font-semibold mb-1 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Descripción (opcional)</p>
          <input type="text" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} placeholder={formType === 'transfer' ? 'Ej. Crema facial (TDC)' : 'Ej. Tacos, Uber, Renta'} className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }} />
        </div>
        {/* La tienda no aplica a un pago de MSI: la tienda es la del plan. */}
        {(formType === 'expense' || (formType === 'transfer' && form.taggedAsExpense && expenseMode !== 'msi')) && (
          <StoreInput value={form.store || ''} onChange={(v) => setForm(f => ({ ...f, store: v }))} knownStores={knownStores} />
        )}
        {/* Con desglose, tamaño/marca/cantidad viven en cada concepto. */}
        {!breakdown && (formType === 'expense' || (formType === 'transfer' && form.taggedAsExpense)) && (
          <div className="grid grid-cols-3 gap-2">
            <div>
              <p className="text-xs font-semibold mb-1 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Tamaño</p>
              <input type="text" value={form.size || ''} onChange={e => setForm(f => ({ ...f, size: e.target.value }))} placeholder="Ej. 1L" className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }} />
            </div>
            <div>
              <p className="text-xs font-semibold mb-1 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Marca</p>
              <input type="text" value={form.brand || ''} onChange={e => setForm(f => ({ ...f, brand: e.target.value }))} placeholder="Ej. Lala" className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }} />
            </div>
            <div>
              <p className="text-xs font-semibold mb-1 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Cantidad</p>
              <input type="text" value={form.quantity || ''} onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))} placeholder="Ej. 2" className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }} />
            </div>
          </div>
        )}
        {formType === 'income' && (
          <div>
            <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Programa / promoción (opcional)</p>
            <BenefitProgramPicker
              programs={benefitPrograms}
              accounts={accounts}
              selectedId={form.benefitProgramId}
              onSelect={(id) => setForm(f => ({ ...f, benefitProgramId: id }))}
              onCreate={onCreateBenefitProgram}
            />
          </div>
        )}
        <div>
          <p className="text-xs font-semibold mb-1 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>Fecha</p>
          <DateInput value={form.date} onChange={d => setForm(f => ({ ...f, date: d }))} className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, border: `1px solid ${COLORS.border}` }} />
        </div>
      </div>

      <div className="px-5 mt-6 mb-6">
        {confirmDelete ? (
          <div className="rounded-xl p-3" style={{ backgroundColor: COLORS.expenseSoft }}>
            <p className="text-sm font-medium mb-2" style={{ color: COLORS.expense }}>
              {savedExtras.length === 0
                ? '¿Eliminar este movimiento?'
                : `¿Eliminar este movimiento y ${savedExtras.length === 1 ? 'su otro pago' : `sus otros ${savedExtras.length} pagos`}?`}
            </p>
            <div className="flex gap-2">
              <button onClick={() => setConfirmDelete(false)} className="flex-1 py-2 rounded-lg text-sm font-medium" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text }}>Cancelar</button>
              <button onClick={() => editingId && onDelete(editingId)} className="flex-1 py-2 rounded-lg text-sm font-semibold" style={{ backgroundColor: COLORS.expense, color: COLORS.bg }}>Eliminar</button>
            </div>
          </div>
        ) : confirmRemoval && removedExtras.length > 0 ? (
          // El `ref` la trae a la vista: es más alta que los botones que sustituye.
          <div ref={el => el?.scrollIntoView?.({ block: 'nearest' })} className="rounded-xl p-3" style={{ backgroundColor: COLORS.expenseSoft }}>
            <p className="text-sm font-medium mb-1" style={{ color: COLORS.expense }}>
              {removedExtras.length === 1 ? 'Al guardar se eliminará este pago:' : `Al guardar se eliminarán estos ${removedExtras.length} pagos:`}
            </p>
            <ul className="text-sm mb-1" style={{ color: COLORS.text }}>
              {removedExtras.map(leg => (
                <li key={leg.id} className="flex justify-between gap-2">
                  <span className="truncate">{leg.paidBy || accountName(leg.accountId)}</span>
                  <span className="font-mono-custom">{formatMoney(leg.amount)}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs mb-2" style={{ color: COLORS.textMuted }}>
              El pago principal quedará por {formatMoney(splitSummary ? splitSummary.mainAmount : parseFloat(form.amount) || 0)}.
            </p>
            <div className="flex gap-2">
              <button onClick={() => setConfirmRemoval(false)} className="flex-1 py-2 rounded-lg text-sm font-medium" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text }}>Cancelar</button>
              <button disabled={!isValid} onClick={() => onSave(form)} className="flex-1 py-2 rounded-lg text-sm font-semibold disabled:opacity-40" style={{ backgroundColor: COLORS.expense, color: COLORS.bg }}>Guardar y eliminar</button>
            </div>
          </div>
        ) : (
          <div className="flex gap-3">
            {editingId && (
              <button onClick={() => setConfirmDelete(true)} aria-label="Eliminar movimiento" className="px-4 py-3 rounded-xl" style={{ backgroundColor: COLORS.expenseSoft, color: COLORS.expense }}>
                <Trash2 size={18} />
              </button>
            )}
            <button disabled={!isValid} onClick={() => (removedExtras.length > 0 ? setConfirmRemoval(true) : onSave(form))} className="flex-1 py-3 rounded-xl font-semibold text-sm disabled:opacity-40" style={{ backgroundColor: TYPE_META[formType].color, color: COLORS.bg }}>
              {editingId ? 'Guardar cambios' : 'Agregar'}
            </button>
          </div>
        )}
      </div>
    </SheetOverlay>
  );
}
