/* Las 6 colecciones que se persisten, más el flag de hidratación.

   Es el único estado que sale y entra de IndexedDB; todo lo demás (filtros,
   modales, borrador del formulario) es efímero y vive en `ui-slice`. */

import type { StateCreator } from 'zustand';
import {
  DEFAULT_ACCOUNTS,
  DEFAULT_CATEGORIES,
  buildDefaultInstallmentPlans,
  buildDefaultTransactions,
} from '../../shared/domain/defaults';
import type {
  Account,
  BenefitProgram,
  Category,
  DataState,
  InstallmentPlan,
  Tombstone,
  Transaction,
} from '../../shared/domain/types';
import type { Effect } from '../../shared/domain/effect';
import {
  HISTORY_FAILED_MESSAGE, HISTORY_LOADING_MESSAGE, LOAD_FAILED_MESSAGE, OFFLINE_COPY_MESSAGE,
} from '../../shared/domain/errors';
import { applyChanges, resolveAgainst } from '../../shared/domain/state-diff';
import { hydrateFrom, readStoredState } from '../application/hydrate';
import { migrateToFirestore } from '../application/migrate-to-firestore';
import * as RT from 'fp-ts/ReaderTask';
import type { Deps } from '../dependencies';
import { runRT } from '../run';
import { makeSetter } from './setter';
import type { Setter } from './setter';
import type { HiloStore } from './index';

export type DataSlice = {
  /** Hasta que no sea `true`, `App` pinta "Cargando…" y no se persiste nada. */
  loaded: boolean;
  /** `true` si al hidratar NO se pudo leer el estado guardado. Mientras esté
   *  así no se guarda nada (`persistence.ts`): lo que hay en pantalla es la
   *  demo, no los datos del usuario, y guardarlo los pisaría. Se resuelve
   *  recargando. */
  loadFailed: boolean;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  installmentPlans: InstallmentPlan[];
  tombstones: Tombstone[];
  benefitPrograms: BenefitProgram[];

  /* --- Solo con sesión de Google (ver `cloud-sync.ts`) ------------------- */

  /** Lo último que se sabe que está en Firestore. Lo que difiera de esto es lo
   *  que falta guardar. `null` = no hay nada leído de la nube. */
  synced: DataState | null;
  /** `false` mientras `transactions` solo trae los meses recientes. NADA que
   *  dependa de todo el historial puede darse por bueno antes. */
  historyReady: boolean;
  /** Se intentó terminar de cargar el historial y no se pudo. */
  historyFailed: boolean;
  /** Lo que suman los movimientos que faltan por cargar, en centavos. */
  missing: Effect | null;
  /** El primer mes (`YYYY-MM`) que ya está en `transactions`. */
  loadedFrom: string | null;
  /** Sube con cada reemplazo total (restaurar un respaldo): esos se guardan
   *  completos, no como diferencia. */
  replaceRequests: number;

  setAccounts: Setter<Account[]>;
  setCategories: Setter<Category[]>;
  setTransactions: Setter<Transaction[]>;
  setInstallmentPlans: Setter<InstallmentPlan[]>;
  setTombstones: Setter<Tombstone[]>;
  setBenefitPrograms: Setter<BenefitProgram[]>;

  /** Corre el caso de uso `hydrate` y vuelca el resultado. */
  hydrateFromRepositories: () => Promise<void>;
  /** Corre `action` cuando el historial esté completo: ya, si lo está. Si no se
   *  pudo cargar, avisa y no la corre. */
  whenHistoryReady: (action: () => void) => void;
};

/** Las 6 colecciones tal como se guardan, sin lo efímero. */
export const selectDataState = (state: DataSlice): DataState => ({
  accounts: state.accounts,
  categories: state.categories,
  transactions: state.transactions,
  installmentPlans: state.installmentPlans,
  tombstones: state.tombstones,
  benefitPrograms: state.benefitPrograms,
});

/** ¿Están ya los movimientos de ese mes (`YYYY-MM`)? */
export const selectMonthReady = (s: Pick<DataSlice, 'historyReady' | 'loadedFrom'>, month: string): boolean =>
  s.historyReady || (s.loadedFrom !== null && month >= s.loadedFrom);

export const createDataSlice =
  (deps: Deps): StateCreator<HiloStore, [], [], DataSlice> =>
  (set, get, store) => ({
    loaded: false,
    loadFailed: false,
    synced: null,
    historyReady: true,
    historyFailed: false,
    missing: null,
    loadedFrom: null,
    replaceRequests: 0,
    accounts: DEFAULT_ACCOUNTS,
    categories: DEFAULT_CATEGORIES,
    transactions: buildDefaultTransactions(),
    installmentPlans: buildDefaultInstallmentPlans(),
    tombstones: [],
    benefitPrograms: [],

    setAccounts: makeSetter<HiloStore, 'accounts'>(set, 'accounts'),
    setCategories: makeSetter<HiloStore, 'categories'>(set, 'categories'),
    setTransactions: makeSetter<HiloStore, 'transactions'>(set, 'transactions'),
    setInstallmentPlans: makeSetter<HiloStore, 'installmentPlans'>(set, 'installmentPlans'),
    setTombstones: makeSetter<HiloStore, 'tombstones'>(set, 'tombstones'),
    setBenefitPrograms: makeSetter<HiloStore, 'benefitPrograms'>(set, 'benefitPrograms'),

    hydrateFromRepositories: async () => {
      // Siembra Firestore con el snapshot local si hace falta, ANTES de leer
      // — así `hydrate` ya ve el dato recién migrado en el primer arranque.
      const { remote, seeded } = await runRT(migrateToFirestore, deps);
      const { data: stored, cloud, dataLoadFailed, ocrSettings, hideBalances } =
        await runRT(hydrateFrom(seeded ? readStoredState : RT.of(remote)), deps);
      // Lo que este dispositivo registró y nunca se confirmó vuelve a aplicarse
      // sobre lo recién leído. Queda como diferencia contra `synced`, así que la
      // suscripción de guardado lo envía sola.
      const data = stored && cloud ? applyChanges(stored, resolveAgainst(cloud.pending, stored).apply) : stored;
      // UN SOLO `set`, a propósito: el suscriptor de persistencia nunca debe ver
      // las colecciones nuevas sin su `synced`, o las tomaría por cambios.
      set({
        // Cada colección solo se pisa si venía en el blob: un blob viejo puede
        // no traer `tombstones`, y ahí se conserva el valor inicial.
        ...(data?.accounts ? { accounts: data.accounts } : {}),
        ...(data?.categories ? { categories: data.categories } : {}),
        ...(data?.transactions ? { transactions: data.transactions } : {}),
        ...(data?.installmentPlans ? { installmentPlans: data.installmentPlans } : {}),
        ...(data?.tombstones ? { tombstones: data.tombstones } : {}),
        ...(data?.benefitPrograms ? { benefitPrograms: data.benefitPrograms } : {}),
        ...(ocrSettings
          ? { ocrSettings: { apiKey: ocrSettings.apiKey || '', model: ocrSettings.model || '' } }
          : {}),
        hideBalances,
        ...(cloud
          ? {
              synced: stored,
              historyReady: cloud.missing === null,
              missing: cloud.missing,
              loadedFrom: cloud.loadedFrom,
              ...(cloud.source === 'device' ? { toast: OFFLINE_COPY_MESSAGE } : {}),
            }
          : {}),
        loadFailed: dataLoadFailed,
        ...(dataLoadFailed ? { toast: LOAD_FAILED_MESSAGE } : {}),
        loaded: true,
      });
    },

    whenHistoryReady: (action) => {
      if (get().historyReady) { action(); return; }
      if (get().historyFailed) { set({ toast: HISTORY_FAILED_MESSAGE }); return; }
      set({ toast: HISTORY_LOADING_MESSAGE });
      const unsubscribe = store.subscribe((state) => {
        if (!state.historyReady && !state.historyFailed) return;
        unsubscribe();
        if (state.historyReady) action();
        else set({ toast: HISTORY_FAILED_MESSAGE });
      });
    },
  });
