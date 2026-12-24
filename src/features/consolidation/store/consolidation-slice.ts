/* La única acción de "Por transferir". Los campos viven en `data-slice`
   (`transactions`) y en `ui-slice` (`pendingModalOpen`). */

import type { StateCreator } from 'zustand';
import type { Deps } from '../../../app/dependencies';
import { runRIO } from '../../../app/run';
import type { HiloStore } from '../../../app/store';
import { consolidate } from '../application/consolidate';

export type ConsolidationSlice = {
  /** Marca esas transferencias como hechas. Actúa por id, así que es seguro
   *  aunque el historial siga cargando. */
  consolidate: (ids: readonly string[]) => void;
};

export const createConsolidationSlice =
  (deps: Deps): StateCreator<HiloStore, [], [], ConsolidationSlice> =>
  (set, get) => ({
    consolidate: (ids) => {
      const { transactions, toast } = runRIO(consolidate(get().transactions, ids), deps);
      if (toast) set({ transactions, toast });
    },
  });
