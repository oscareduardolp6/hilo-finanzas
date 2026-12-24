/* Componente de RENDERIZADO del historial: props → JSX.

   Antes del refactor esta vista derivaba lo suyo (normalizaba la búsqueda,
   filtraba, agrupaba por día y sacaba las categorías de gasto) — y su gemela de
   escritorio repetía las cuatro cosas, literales. Ahora entra todo hecho desde
   `HistoryContainer`; aquí solo queda el layout. */

import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { COLORS } from '../../../../shared/design/tokens';
import { monthLabel } from '../../../../shared/domain/dates';
import type { Account, Category, InstallmentPlan, Transaction } from '../../../../shared/domain/types';
import type { HistoryFilterType } from '../../domain/filters';
import { HistoryList } from './HistoryList';
import { HistorySearchBox } from './HistorySearchBox';

export type HistoryViewProps = {
  /** Lo que va en lugar de la lista mientras falte historial por cargar. */
  pending?: ReactNode;
  /** Ya filtrados, recortados a lo que toca pintar y agrupados por día, del más
   *  nuevo al más viejo. */
  groups: Array<[string, Transaction[]]>;
  /** Cuántos más cumplen los filtros y todavía no se pintan. */
  remaining: number;
  onShowMore: () => void;
  /** La búsqueda a la que corresponden `groups`: puede ir un instante detrás de
   *  `searchQuery` mientras se teclea. */
  listQuery: string | undefined;
  accounts: Account[];
  categories: Category[];
  /** Solo las de gasto: es lo que ofrece el desplegable de categoría. */
  expenseCategories: Category[];
  installmentPlans: InstallmentPlan[];
  knownStores: string[];
  /** El autocompletado para lo que se lleva escrito. */
  suggestions: string[];
  monthCursor: Date;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  showAllTime: boolean;
  onToggleAllTime: () => void;
  /** Hay búsqueda en curso: el pager de mes se deshabilita. */
  searching: boolean;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  /** Los botones de tipo que tocan (ver `computeTypeFilters`). */
  typeFilters: { id: HistoryFilterType; label: string }[];
  filterType: string;
  onFilterType: (id: string) => void;
  filterCategory: string;
  onFilterCategory: (id: string) => void;
  filterStore: string;
  onFilterStore: (store: string) => void;
  filterAccount: string;
  onFilterAccount: (id: string) => void;
  onOpenTxn: (txn: Transaction) => void;
  /** Modo privado: los montos se reemplazan por un placeholder. */
  hideBalances?: boolean;
};

export function HistoryView({
  groups, remaining, onShowMore, listQuery, accounts, categories, expenseCategories, installmentPlans, knownStores, suggestions,
  monthCursor, onPrevMonth, onNextMonth, showAllTime, onToggleAllTime,
  searching, searchQuery, onSearchChange, typeFilters, filterType, onFilterType,
  filterCategory, onFilterCategory, filterStore, onFilterStore, filterAccount, onFilterAccount, onOpenTxn, hideBalances, pending,
}: HistoryViewProps) {
  return (
    <div className="pt-2">
      <div className="flex items-center gap-2">
        <button onClick={onPrevMonth} disabled={showAllTime || searching} aria-label="Mes anterior" className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-30" style={{ backgroundColor: COLORS.surfaceAlt }}>
          <ChevronLeft size={14} style={{ color: COLORS.textMuted }} />
        </button>
        <p className="text-sm font-medium flex-1 text-center" style={{ color: COLORS.text }}>{showAllTime || searching ? 'Todo el tiempo' : monthLabel(monthCursor)}</p>
        <button onClick={onNextMonth} disabled={showAllTime || searching} aria-label="Mes siguiente" className="w-7 h-7 rounded-full flex items-center justify-center disabled:opacity-30" style={{ backgroundColor: COLORS.surfaceAlt }}>
          <ChevronRight size={14} style={{ color: COLORS.textMuted }} />
        </button>
      </div>
      {searching ? (
        <p className="text-xs font-medium mt-2" style={{ color: COLORS.textFaint }}>Buscando en todo el tiempo</p>
      ) : (
        <button onClick={onToggleAllTime} className="text-xs font-medium mt-2" style={{ color: COLORS.accent }}>
          {showAllTime ? 'Ver por mes' : 'Ver todo el tiempo'}
        </button>
      )}

      <HistorySearchBox value={searchQuery} onChange={onSearchChange} suggestions={suggestions} className="mt-3" />

      <div className="flex gap-2 mt-3 overflow-x-auto hilo-scroll pb-1">
        {typeFilters.map(f => (
          <button key={f.id} onClick={() => onFilterType(f.id)} className="shrink-0 px-3 py-1.5 rounded-full text-xs font-medium" style={{ backgroundColor: filterType === f.id ? COLORS.accent : COLORS.surfaceAlt, color: filterType === f.id ? COLORS.bg : COLORS.textMuted }}>
            {f.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 mt-3">
        <select value={filterCategory} onChange={e => onFilterCategory(e.target.value)} className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }}>
          <option value="all">Todas las categorías</option>
          {expenseCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={filterStore} onChange={e => onFilterStore(e.target.value)} className="w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }}>
          <option value="all">Todas las tiendas</option>
          {knownStores.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={filterAccount} onChange={e => onFilterAccount(e.target.value)} aria-label="Cuenta" className="col-span-2 w-full px-3 py-2 rounded-xl text-sm outline-none" style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }}>
          <option value="all">Todas las cuentas</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </div>

      <div className="mt-4">
        {pending ?? (
          <HistoryList
            groups={groups}
            remaining={remaining}
            onShowMore={onShowMore}
            accounts={accounts}
            categories={categories}
            installmentPlans={installmentPlans}
            query={listQuery}
            onOpenTxn={onOpenTxn}
            hideBalances={hideBalances}
          />
        )}
      </div>
    </div>
  );
}
