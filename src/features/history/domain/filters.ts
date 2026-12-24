/* El filtro del historial: mes / todo-el-tiempo, tipo, categoría, cuenta,
   tienda y búsqueda de texto. Todos se componen, y el orden importa poco salvo por
   uno: **mientras hay búsqueda, el filtro de mes no se aplica**. Buscar es
   siempre en todo el tiempo; si no, el resultado dependería de en qué mes
   estabas parado cuando empezaste a escribir. */

import { monthKey } from '../../../shared/domain/dates';
import { normalizeForSearch } from '../../../shared/domain/search';
import { isPending } from '../../../shared/domain/pending';
import { isFromClaude } from '../../../shared/domain/source';
import type { InstallmentPlan, Transaction } from '../../../shared/domain/types';
import { breakdownSearchText, computeCategoryPortions } from '../../transactions/domain/breakdown';

/** `'msi'`, `'pending'` y `'claude'` no son un `type` de movimiento: son "tiene
 *  plan MSI vinculado", "falta hacer la transferencia" y "lo registró Claude", y
 *  por eso se filtran distinto. */
export type HistoryFilterType = 'all' | 'expense' | 'income' | 'transfer' | 'msi' | 'pending' | 'claude';

export const HISTORY_TYPE_FILTERS: { id: HistoryFilterType; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'expense', label: 'Gastos' },
  { id: 'income', label: 'Ingresos' },
  { id: 'transfer', label: 'Transferencias' },
  { id: 'msi', label: 'MSI' },
];

const OPTIONAL_TYPE_FILTERS: { id: HistoryFilterType; label: string; matches: (t: Transaction) => boolean }[] = [
  { id: 'pending', label: 'Por transferir', matches: isPending },
  { id: 'claude', label: 'De Claude', matches: isFromClaude },
];

/** Estos botones solo aparecen si hay algo que filtrar (o si ya están puestos):
 *  quien no usa el MCP, por ejemplo, no ve nunca el de Claude. */
export const computeTypeFilters = (transactions: Transaction[], filterType: string): typeof HISTORY_TYPE_FILTERS => [
  ...HISTORY_TYPE_FILTERS,
  ...OPTIONAL_TYPE_FILTERS
    .filter((f) => filterType === f.id || transactions.some(f.matches))
    .map(({ id, label }) => ({ id, label })),
];

export type HistoryFilter = {
  transactions: Transaction[];
  installmentPlans: InstallmentPlan[];
  showAllTime: boolean;
  searching: boolean;
  /** Ya normalizado con `normalizeForSearch` y sin espacios alrededor. */
  q: string;
  monthCursor: Date;
  filterType: string;
  filterCategory: string;
  filterStore: string;
  /** `'all'` o el id de una cuenta. Opcional: los llamadores previos al filtro
   *  de cuenta no lo pasan y significa "todas". */
  filterAccount?: string;
};

/* Los campos se leen con acceso laxo por la misma razón de siempre: hay
   registros guardados por versiones anteriores cuyas combinaciones la unión de
   tipos ya no admite, y perder uno aquí sería esconder un movimiento del
   usuario. */
type LooseTransaction = {
  date?: string;
  type?: string;
  store?: string | null;
  description?: string | null;
  categoryId?: string | null;
  taggedAsExpense?: boolean;
  accountId?: string;
  fromAccountId?: string;
  toAccountId?: string;
  installmentPlanId?: string | null;
};

const loose = (t: Transaction): LooseTransaction => t as LooseTransaction;

export function filterHistoryTransactions({
  transactions, installmentPlans, showAllTime, searching, q, monthCursor,
  filterType, filterCategory, filterStore, filterAccount = 'all',
}: HistoryFilter): Transaction[] {
  let list = transactions;
  if (!showAllTime && !searching) {
    const key = monthKey(monthCursor);
    list = list.filter(t => t.date && t.date.startsWith(key));
  }
  if (filterType === 'msi') list = list.filter(t => !!loose(t).installmentPlanId);
  else if (filterType === 'claude') list = list.filter(isFromClaude);
  else if (filterType === 'pending') list = list.filter(isPending);
  else if (filterType !== 'all') list = list.filter(t => t.type === filterType);
  if (filterCategory !== 'all') {
    list = list.filter(t => {
      const x = loose(t);
      return (
        (x.type === 'expense' && x.categoryId === filterCategory) ||
        (x.type === 'income' && x.categoryId === filterCategory) ||
        // Una transferencia solo entra por categoría si cuenta como gasto.
        (x.type === 'transfer' && !!x.taggedAsExpense && x.categoryId === filterCategory) ||
        // Un renglón del desglose con otra categoría también lo hace aparecer:
        // filtrar por "Regalos" encuentra la cena donde se invitó a alguien.
        computeCategoryPortions(t).some(p => p.categoryId === filterCategory && p.amount > 0)
      );
    });
  }
  if (filterAccount !== 'all') {
    list = list.filter(t => {
      const x = loose(t);
      // Una transferencia toca a las dos cuentas: aparece en la de origen y en la
      // de destino.
      return x.type === 'transfer'
        ? x.fromAccountId === filterAccount || x.toAccountId === filterAccount
        : x.accountId === filterAccount;
    });
  }
  if (filterStore !== 'all') list = list.filter(t => loose(t).store === filterStore);
  if (searching) {
    list = list.filter(t => {
      const x = loose(t);
      const plan = x.installmentPlanId ? installmentPlans.find(p => p.id === x.installmentPlanId) : null;
      // El plan vinculado entra en la búsqueda: un abono de MSI se encuentra por
      // el nombre de la compra, aunque su propia descripción no lo diga.
      // Y los conceptos del desglose: "nigiri" encuentra la cena en El Sato.
      const hay = [x.description, x.store, plan && plan.description, plan && plan.store, ...breakdownSearchText(t)]
        .map(normalizeForSearch)
        .join(' ');
      return hay.includes(q);
    });
  }
  return list;
}

/** Las tiendas y descripciones ya usadas (movimientos y planes incluidos), de la
 *  más reciente a la más vieja: la materia prima del autocompletado. Sigue el
 *  mismo criterio de recencia que `computeRecentTxns` (fecha, `createdAt` como
 *  desempate). Lo que se ofrece según lo escrito lo decide `matchSuggestions`. */
export function computeHistorySuggestions(
  transactions: Transaction[],
  installmentPlans: InstallmentPlan[],
  limit = 10,
): string[] {
  const latest = new Map<string, [string, number]>(); // valor -> [fecha, createdAt] más reciente visto
  const consider = (value: string | null | undefined, date: string | undefined, createdAt: number | undefined) => {
    if (!value) return;
    const stamp: [string, number] = [date || '', createdAt || 0];
    const prev = latest.get(value);
    if (!prev || stamp[0] > prev[0] || (stamp[0] === prev[0] && stamp[1] > prev[1])) {
      latest.set(value, stamp);
    }
  };
  transactions.forEach(t => {
    const x = loose(t);
    consider(x.store, t.date, t.createdAt);
    consider(x.description, t.date, t.createdAt);
  });
  installmentPlans.forEach(p => {
    consider(p.store, p.startDate, p.createdAt);
    consider(p.description, p.startDate, p.createdAt);
  });
  return Array.from(latest.entries())
    .sort((a, b) => b[1][0].localeCompare(a[1][0]) || b[1][1] - a[1][1])
    .slice(0, limit)
    .map(([value]) => value);
}

/** Las sugerencias para lo que se lleva escrito. `candidates` viene de la más
 *  reciente a la más vieja, y ese orden se respeta dentro de cada nivel: primero
 *  las que empiezan igual, luego las que tienen una palabra que empieza igual, y
 *  al final las que solo lo contienen.
 *
 *  `q` va normalizado, como en `HistoryFilter`. "Oxxo" y "OXXO" son la misma
 *  sugerencia, y lo que ya está escrito completo no se vuelve a ofrecer. */
export function matchSuggestions(candidates: readonly string[], q: string, limit = 6): string[] {
  if (!q) return [];
  const seen = new Set<string>([q]);
  const levels: [string[], string[], string[]] = [[], [], []];
  for (const value of candidates) {
    const text = normalizeForSearch(value).trim();
    if (!text.includes(q) || seen.has(text)) continue;
    seen.add(text);
    levels[text.startsWith(q) ? 0 : text.includes(` ${q}`) ? 1 : 2].push(value);
  }
  return levels.flat().slice(0, limit);
}
