/* El store de Hilo, compuesto por slices.

   `createStore` VANILLA, no `create`: el store se construye por montaje y se
   entrega por contexto (ver `store-context.tsx`), no como singleton de módulo.
   Es deliberado y no negociable — el estado vivía en `App`, así que se
   reiniciaba en cada `render()`. Un singleton filtraría estado entre los 27
   tests de integración y rompería el que hace `cleanup()` y remonta para probar
   la rehidratación. Como efecto secundario feliz, las dependencias se inyectan
   al construirlo, que es lo que hace testeable el store. */

import { createStore } from 'zustand/vanilla';
import { subscribeWithSelector } from 'zustand/middleware';
import { createAccountsSlice } from '../../features/accounts/store/accounts-slice';
import type { AccountsSlice } from '../../features/accounts/store/accounts-slice';
import { createBackupSlice } from '../../features/backup/store/backup-slice';
import type { BackupSlice } from '../../features/backup/store/backup-slice';
import { createBenefitsSlice } from '../../features/benefits/store/benefits-slice';
import type { BenefitsSlice } from '../../features/benefits/store/benefits-slice';
import { createCategoriesSlice } from '../../features/categories/store/categories-slice';
import type { CategoriesSlice } from '../../features/categories/store/categories-slice';
import { createConsolidationSlice } from '../../features/consolidation/store/consolidation-slice';
import type { ConsolidationSlice } from '../../features/consolidation/store/consolidation-slice';
import { createDashboardSlice } from '../../features/dashboard/store/dashboard-slice';
import type { DashboardSlice } from '../../features/dashboard/store/dashboard-slice';
import { createMonefySlice } from '../../features/monefy-import/store/monefy-slice';
import type { MonefySlice } from '../../features/monefy-import/store/monefy-slice';
import { createSettingsActionsSlice } from '../../features/settings/store/settings-actions-slice';
import type { SettingsActionsSlice } from '../../features/settings/store/settings-actions-slice';
import { createReceiptSlice } from '../../features/receipt-ocr/store/receipt-slice';
import type { ReceiptSlice } from '../../features/receipt-ocr/store/receipt-slice';
import { createInstallmentsSlice } from '../../features/installments/store/installments-slice';
import type { InstallmentsSlice } from '../../features/installments/store/installments-slice';
import { createTransactionsSlice } from '../../features/transactions/store/transactions-slice';
import type { TransactionsSlice } from '../../features/transactions/store/transactions-slice';
import type { Deps } from '../dependencies';
import { createDataSlice } from './data-slice';
import type { DataSlice } from './data-slice';
import { createSettingsSlice } from './settings-slice';
import type { SettingsSlice } from './settings-slice';
import { createUiSlice } from './ui-slice';
import type { UiSlice } from './ui-slice';

/* Las slices de `app/store/` aportan CAMPOS, agrupados por ciclo de vida
   (persistido / efímero / config). Las de `features/<f>/store/` aportan solo
   ACCIONES sobre esos campos — así una feature se migra sin mover estado. */
export type HiloStore = DataSlice &
  UiSlice &
  SettingsSlice &
  AccountsSlice &
  TransactionsSlice &
  CategoriesSlice &
  InstallmentsSlice &
  DashboardSlice &
  BackupSlice &
  MonefySlice &
  ReceiptSlice &
  SettingsActionsSlice &
  BenefitsSlice &
  ConsolidationSlice;

export type HiloStoreApi = ReturnType<typeof createHiloStore>;

export const createHiloStore = (deps: Deps) =>
  createStore<HiloStore>()(
    subscribeWithSelector((...args) => ({
      ...createDataSlice(deps)(...args),
      ...createUiSlice(...args),
      ...createSettingsSlice(...args),
      ...createAccountsSlice(deps)(...args),
      ...createTransactionsSlice(deps)(...args),
      ...createCategoriesSlice(deps)(...args),
      ...createInstallmentsSlice(deps)(...args),
      ...createDashboardSlice(...args),
      ...createBackupSlice(deps)(...args),
      ...createMonefySlice(deps)(...args),
      ...createReceiptSlice(deps)(...args),
      ...createSettingsActionsSlice(deps)(...args),
      ...createBenefitsSlice(deps)(...args),
      ...createConsolidationSlice(deps)(...args),
    })),
  );

export { selectDataState } from './data-slice';
export type {
  DataSlice, UiSlice, SettingsSlice, AccountsSlice, TransactionsSlice, CategoriesSlice,
  InstallmentsSlice, DashboardSlice, BackupSlice, MonefySlice, ReceiptSlice,
  SettingsActionsSlice, BenefitsSlice, ConsolidationSlice,
};
