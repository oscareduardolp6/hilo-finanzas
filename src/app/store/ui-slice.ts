/* Estado efímero: navegación, filtros, borrador del formulario y modales.
   Nada de esto se hidrata ni se persiste — igual que antes del refactor. */

import type { StateCreator } from 'zustand';
import { DEFAULT_EVOLUTION_RANGE } from '../../features/evolution/domain/series';
import type { EvolutionRangeId } from '../../features/evolution/domain/series';
import type { TransactionFormDraft } from '../../features/transactions/domain/form';
import type { Account, BenefitProgram, InstallmentPlan, TransactionType } from '../../shared/domain/types';
import { makeSetter } from './setter';
import type { Setter } from './setter';
import type { HiloStore } from './index';

/** El formulario de movimiento es un borrador libre (los inputs son strings),
 *  no un `Transaction`; se convierte a movimiento al guardar. */
export type TransactionForm = TransactionFormDraft | null;

export type UiSlice = {
  activeTab: string;
  monthCursor: Date;
  showAllTime: boolean;
  filterType: string;
  filterCategory: string;
  filterStore: string;
  filterAccount: string;
  /** Efímero como los demás filtros: no se hidrata ni se persiste. */
  searchQuery: string;
  /** El plazo de la gráfica de Evolución. Efímero, como los filtros. */
  evolutionRange: EvolutionRangeId;

  sheetOpen: boolean;
  formType: TransactionType;
  editingId: string | null;
  form: TransactionForm;

  accountModalOpen: boolean;
  /** La cuenta que se está editando, o `null` si el formulario es un alta.
   *  Ya tipada porque `accounts` es la primera feature migrada; las demás
   *  seguirán en `unknown` hasta que les toque. */
  editingAccount: Account | null;
  msiModalOpen: boolean;
  /** El plan que se está editando, o `null` si el formulario es un alta. */
  editingPlan: InstallmentPlan | null;
  settingsOpen: boolean;
  importModalOpen: boolean;
  backupModalOpen: boolean;
  receiptModalOpen: boolean;
  benefitsModalOpen: boolean;
  exclusionsModalOpen: boolean;
  /** La hoja "Cuentas predeterminadas" (feature `accounts`). */
  defaultAccountsModalOpen: boolean;
  /** La hoja "Por transferir" (feature `consolidation`). */
  pendingModalOpen: boolean;
  /** El programa que se está editando, o `null` si el formulario es un alta. */
  editingBenefitProgram: BenefitProgram | null;

  toast: string | null;

  setActiveTab: Setter<string>;
  setMonthCursor: Setter<Date>;
  setShowAllTime: Setter<boolean>;
  setFilterType: Setter<string>;
  setFilterCategory: Setter<string>;
  setFilterStore: Setter<string>;
  setFilterAccount: Setter<string>;
  setSearchQuery: Setter<string>;
  setEvolutionRange: Setter<EvolutionRangeId>;

  setSheetOpen: Setter<boolean>;
  setFormType: Setter<TransactionType>;
  setEditingId: Setter<string | null>;
  setForm: Setter<TransactionForm>;

  setAccountModalOpen: Setter<boolean>;
  setEditingAccount: Setter<Account | null>;
  setMsiModalOpen: Setter<boolean>;
  setEditingPlan: Setter<InstallmentPlan | null>;
  setSettingsOpen: Setter<boolean>;
  setImportModalOpen: Setter<boolean>;
  setBackupModalOpen: Setter<boolean>;
  setReceiptModalOpen: Setter<boolean>;
  setBenefitsModalOpen: Setter<boolean>;
  setExclusionsModalOpen: Setter<boolean>;
  setDefaultAccountsModalOpen: Setter<boolean>;
  setPendingModalOpen: Setter<boolean>;
  setEditingBenefitProgram: Setter<BenefitProgram | null>;

  setToast: Setter<string | null>;
};

/** Primer día del mes en curso, a medianoche — el cursor arranca ahí. */
const currentMonthStart = (): Date => {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
};

export const createUiSlice: StateCreator<HiloStore, [], [], UiSlice> = (set) => ({
  activeTab: 'home',
  monthCursor: currentMonthStart(),
  showAllTime: false,
  filterType: 'all',
  filterCategory: 'all',
  filterStore: 'all',
  filterAccount: 'all',
  searchQuery: '',
  evolutionRange: DEFAULT_EVOLUTION_RANGE,

  sheetOpen: false,
  formType: 'expense',
  editingId: null,
  form: null,

  accountModalOpen: false,
  editingAccount: null,
  msiModalOpen: false,
  editingPlan: null,
  settingsOpen: false,
  importModalOpen: false,
  backupModalOpen: false,
  receiptModalOpen: false,
  benefitsModalOpen: false,
  exclusionsModalOpen: false,
  defaultAccountsModalOpen: false,
  pendingModalOpen: false,
  editingBenefitProgram: null,

  toast: null,

  setActiveTab: makeSetter<HiloStore, 'activeTab'>(set, 'activeTab'),
  setMonthCursor: makeSetter<HiloStore, 'monthCursor'>(set, 'monthCursor'),
  setShowAllTime: makeSetter<HiloStore, 'showAllTime'>(set, 'showAllTime'),
  setFilterType: makeSetter<HiloStore, 'filterType'>(set, 'filterType'),
  setFilterCategory: makeSetter<HiloStore, 'filterCategory'>(set, 'filterCategory'),
  setFilterStore: makeSetter<HiloStore, 'filterStore'>(set, 'filterStore'),
  setFilterAccount: makeSetter<HiloStore, 'filterAccount'>(set, 'filterAccount'),
  setSearchQuery: makeSetter<HiloStore, 'searchQuery'>(set, 'searchQuery'),
  setEvolutionRange: makeSetter<HiloStore, 'evolutionRange'>(set, 'evolutionRange'),

  setSheetOpen: makeSetter<HiloStore, 'sheetOpen'>(set, 'sheetOpen'),
  setFormType: makeSetter<HiloStore, 'formType'>(set, 'formType'),
  setEditingId: makeSetter<HiloStore, 'editingId'>(set, 'editingId'),
  setForm: makeSetter<HiloStore, 'form'>(set, 'form'),

  setAccountModalOpen: makeSetter<HiloStore, 'accountModalOpen'>(set, 'accountModalOpen'),
  setEditingAccount: makeSetter<HiloStore, 'editingAccount'>(set, 'editingAccount'),
  setMsiModalOpen: makeSetter<HiloStore, 'msiModalOpen'>(set, 'msiModalOpen'),
  setEditingPlan: makeSetter<HiloStore, 'editingPlan'>(set, 'editingPlan'),
  setSettingsOpen: makeSetter<HiloStore, 'settingsOpen'>(set, 'settingsOpen'),
  setImportModalOpen: makeSetter<HiloStore, 'importModalOpen'>(set, 'importModalOpen'),
  setBackupModalOpen: makeSetter<HiloStore, 'backupModalOpen'>(set, 'backupModalOpen'),
  setReceiptModalOpen: makeSetter<HiloStore, 'receiptModalOpen'>(set, 'receiptModalOpen'),
  setBenefitsModalOpen: makeSetter<HiloStore, 'benefitsModalOpen'>(set, 'benefitsModalOpen'),
  setExclusionsModalOpen: makeSetter<HiloStore, 'exclusionsModalOpen'>(set, 'exclusionsModalOpen'),
  setDefaultAccountsModalOpen: makeSetter<HiloStore, 'defaultAccountsModalOpen'>(set, 'defaultAccountsModalOpen'),
  setPendingModalOpen: makeSetter<HiloStore, 'pendingModalOpen'>(set, 'pendingModalOpen'),
  setEditingBenefitProgram: makeSetter<HiloStore, 'editingBenefitProgram'>(set, 'editingBenefitProgram'),

  setToast: makeSetter<HiloStore, 'toast'>(set, 'toast'),
});
