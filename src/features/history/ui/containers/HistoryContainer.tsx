/* Componente de LÓGICA del historial: lee el store, deriva y liga los filtros.

   Aquí se junta lo que estaba en dos sitios a la vez: los dos `useMemo` que le
   quedaban a `AppBody` (tiendas conocidas y sugerencias) y las cuatro
   derivaciones que cada vista repetía por su cuenta (normalizar la búsqueda,
   filtrar, agrupar por día y sacar las categorías de gasto).

   Los filtros son campos del `ui-slice`, así que esta feature no necesita slice
   propio: liga sus setters. La única acción de historial que existe vive en
   `dashboard` (`showCategoryInHistory`), porque el disparo es de allá. */

import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import { selectMonthReady } from '../../../../app/store/data-slice';
import { useHiloStore } from '../../../../app/store-context';
import { addMonths, monthKey } from '../../../../shared/domain/dates';
import { groupByDate } from '../../../../shared/domain/grouping';
import { normalizeForSearch } from '../../../../shared/domain/search';
import { HistoryPending } from '../../../../shared/ui/history-pending';
import { computeKnownStores } from '../../../transactions/domain/queries';
import { computeHistorySuggestions, computeTypeFilters, filterHistoryTransactions, matchSuggestions } from '../../domain/filters';
import { HistoryView } from '../components/HistoryView';
import { HistoryViewDesktop } from '../components/HistoryViewDesktop';

/** Cuántos movimientos se pintan de entrada, y cuántos más cada vez que se llega
 *  al final. Pintar las miles de filas que cumplen "a" es lo que congelaba el
 *  buscador, no filtrarlas. */
const PAGE_SIZE = 50;

export type HistoryContainerProps = {
  desktop?: boolean;
};

export function HistoryContainer({ desktop }: HistoryContainerProps) {
  const accounts = useHiloStore((s) => s.accounts);
  const categories = useHiloStore((s) => s.categories);
  const transactions = useHiloStore((s) => s.transactions);
  const installmentPlans = useHiloStore((s) => s.installmentPlans);

  const monthCursor = useHiloStore((s) => s.monthCursor);
  const showAllTime = useHiloStore((s) => s.showAllTime);
  const filterType = useHiloStore((s) => s.filterType);
  const filterCategory = useHiloStore((s) => s.filterCategory);
  const filterStore = useHiloStore((s) => s.filterStore);
  const filterAccount = useHiloStore((s) => s.filterAccount);
  const searchQuery = useHiloStore((s) => s.searchQuery);
  const hideBalances = useHiloStore((s) => s.hideBalances);

  const setMonthCursor = useHiloStore((s) => s.setMonthCursor);
  const setShowAllTime = useHiloStore((s) => s.setShowAllTime);
  const setFilterType = useHiloStore((s) => s.setFilterType);
  const setFilterCategory = useHiloStore((s) => s.setFilterCategory);
  const setFilterStore = useHiloStore((s) => s.setFilterStore);
  const setFilterAccount = useHiloStore((s) => s.setFilterAccount);
  const setSearchQuery = useHiloStore((s) => s.setSearchQuery);
  const openEditSheet = useHiloStore((s) => s.openEditSheet);

  const q = normalizeForSearch((searchQuery || '').trim());
  const searching = q.length > 0;

  // La lista va un paso detrás del input: React pinta primero la letra y luego
  // los resultados, y si llega otra letra abandona los que ya no sirven.
  const listQuery = useDeferredValue(searchQuery || '').trim();
  const listQ = normalizeForSearch(listQuery);
  const listSearching = listQ.length > 0;

  const filtered = useMemo(
    () => filterHistoryTransactions({
      transactions, installmentPlans, showAllTime, searching: listSearching, q: listQ, monthCursor,
      filterType, filterCategory, filterStore, filterAccount,
    }),
    [transactions, installmentPlans, showAllTime, listSearching, listQ, monthCursor, filterType, filterCategory, filterStore, filterAccount],
  );

  // Cambiar cualquier filtro vuelve a la primera página: lo que se había
  // desplegado era de otra lista. Editar un movimiento, en cambio, no la recorta.
  const listKey = JSON.stringify([listQ, showAllTime, monthKey(monthCursor), filterType, filterCategory, filterStore, filterAccount]);
  const [shown, setShown] = useState({ key: listKey, limit: PAGE_SIZE });
  const limit = shown.key === listKey ? shown.limit : PAGE_SIZE;
  const showMore = useCallback(() => setShown({ key: listKey, limit: limit + PAGE_SIZE }), [listKey, limit]);

  // La búsqueda y "Todo el historial" necesitan todos los meses; si no, basta con
  // que esté el que se mira.
  const historyReady = useHiloStore((s) => s.historyReady);
  const monthReady = useHiloStore((s) => selectMonthReady(s, monthKey(s.monthCursor)));
  const historyFailed = useHiloStore((s) => s.historyFailed);
  const ready = searching || showAllTime ? historyReady : monthReady;

  const groups = useMemo(() => groupByDate(filtered, limit), [filtered, limit]);

  const expenseCategories = useMemo(() => categories.filter(c => c.type === 'expense'), [categories]);

  const knownStores = useMemo(
    () => computeKnownStores(transactions, installmentPlans),
    [transactions, installmentPlans],
  );
  const candidates = useMemo(
    () => computeHistorySuggestions(transactions, installmentPlans, Infinity),
    [transactions, installmentPlans],
  );
  const suggestions = useMemo(() => matchSuggestions(candidates, q), [candidates, q]);

  const typeFilters = useMemo(() => computeTypeFilters(transactions, filterType), [transactions, filterType]);

  const View = desktop ? HistoryViewDesktop : HistoryView;

  return (
    <View
      groups={groups}
      remaining={Math.max(0, filtered.length - limit)}
      onShowMore={showMore}
      listQuery={listSearching ? listQuery : undefined}
      pending={ready ? undefined : <HistoryPending failed={historyFailed} />}
      accounts={accounts}
      categories={categories}
      expenseCategories={expenseCategories}
      installmentPlans={installmentPlans}
      knownStores={knownStores}
      suggestions={suggestions}
      monthCursor={monthCursor}
      onPrevMonth={() => setMonthCursor((d) => addMonths(d, -1))}
      onNextMonth={() => setMonthCursor((d) => addMonths(d, 1))}
      showAllTime={showAllTime}
      onToggleAllTime={() => setShowAllTime((s) => !s)}
      searching={searching}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      typeFilters={typeFilters}
      filterType={filterType}
      onFilterType={setFilterType}
      filterCategory={filterCategory}
      onFilterCategory={setFilterCategory}
      filterStore={filterStore}
      onFilterStore={setFilterStore}
      filterAccount={filterAccount}
      onFilterAccount={setFilterAccount}
      onOpenTxn={openEditSheet}
      hideBalances={hideBalances}
    />
  );
}
