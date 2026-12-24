/* La lista de movimientos del historial, la misma en móvil y escritorio.

   Dos cosas la mantienen rápida con miles de movimientos: solo recibe los que
   toca pintar (el container corta; aquí se piden más al llegar al final) y va en
   `memo`, para que teclear en el buscador no la vuelva a pintar hasta que haya
   resultados nuevos. */

import { memo, useEffect, useRef } from 'react';
import { COLORS } from '../../../../shared/design/tokens';
import type { Account, Category, InstallmentPlan, Transaction } from '../../../../shared/domain/types';
import { EmptyState } from '../../../../shared/ui/empty-state';
import { TransactionRow } from '../../../../shared/ui/transaction-row';

export type HistoryListProps = {
  /** Agrupados por día, del más nuevo al más viejo; ya recortados. */
  groups: Array<[string, Transaction[]]>;
  /** Cuántos movimientos más cumplen los filtros y todavía no se pintan. */
  remaining: number;
  onShowMore: () => void;
  accounts: Account[];
  categories: Category[];
  installmentPlans: InstallmentPlan[];
  /** Lo buscado, para resaltarlo. Sin búsqueda, `undefined`. */
  query: string | undefined;
  onOpenTxn: (txn: Transaction) => void;
  /** Modo privado: los montos se reemplazan por un placeholder. */
  hideBalances?: boolean;
};

export const HistoryList = memo(function HistoryList({
  groups, remaining, onShowMore, accounts, categories, installmentPlans, query, onOpenTxn, hideBalances,
}: HistoryListProps) {
  if (groups.length === 0) {
    return <EmptyState text={query ? 'No hay movimientos que coincidan.' : 'No hay movimientos con estos filtros.'} />;
  }
  return (
    <>
      {groups.map(([label, list]) => (
        <div key={label} className="mt-4 first:mt-0">
          <p className="text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: COLORS.textFaint }}>{label}</p>
          {list.map(t => <TransactionRow key={t.id} txn={t} accounts={accounts} categories={categories} plans={installmentPlans} query={query} onClick={() => onOpenTxn(t)} hideBalances={hideBalances} />)}
        </div>
      ))}
      {remaining > 0 && <ShowMore remaining={remaining} onShowMore={onShowMore} />}
    </>
  );
});

/** Pide más al acercarse al final. Sigue siendo un botón para el teclado y para
 *  donde no haya `IntersectionObserver`. */
function ShowMore({ remaining, onShowMore }: { remaining: number; onShowMore: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);

  // Depende de `remaining` a propósito: el observer solo avisa cuando CAMBIA la
  // visibilidad, así que si tras cargar más el botón sigue a la vista hay que
  // volver a observarlo.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    // El margen solo cuenta si `root` es el contenedor que de verdad hace scroll.
    const observer = new IntersectionObserver(
      (entries) => { if (entries.some(e => e.isIntersecting)) onShowMore(); },
      { root: el.closest('.hilo-scroll'), rootMargin: '600px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [remaining, onShowMore]);

  return (
    <button ref={ref} onClick={onShowMore} className="w-full py-3 mt-2 text-xs font-medium" style={{ color: COLORS.accent }}>
      Mostrar más ({remaining})
    </button>
  );
}
