/* Caso de uso: marcar (o desmarcar) una categoría como excluida del balance.

   Solo cambia la marca; quién la respeta es `dashboard/domain/totals.ts`. */

import type { ReaderIO } from 'fp-ts/ReaderIO';
import type { Deps } from '../../../app/dependencies';
import type { Category } from '../../../shared/domain/types';

export const setCategoryExclusion =
  (categories: Category[], id: string, excluded: boolean): ReaderIO<Deps, Category[]> =>
  (deps) =>
  () =>
    categories.map(c => (c.id === id ? { ...c, excludeFromTotals: excluded, updatedAt: deps.clock() } : c));
