/* Componente de RENDERIZADO: qué cuenta sale elegida al registrar un gasto o
   una transferencia. */

import { X } from 'lucide-react';
import { COLORS } from '../../../../shared/design/tokens';
import type { Account, AccountDefaultRole } from '../../../../shared/domain/types';
import { AccountChips } from '../../../../shared/ui/account-chips';
import { SheetOverlay } from '../../../../shared/ui/sheet-overlay';
import { findDefaultAccount } from '../../domain/default-accounts';

export type DefaultAccountsModalProps = {
  accounts: Account[];
  /** `null` quita la preferencia. */
  onSelect: (role: AccountDefaultRole, accountId: string | null) => void;
  onClose: () => void;
  desktop?: boolean;
};

const ROLES: { role: AccountDefaultRole; label: string }[] = [
  { role: 'expense', label: 'Gastos' },
  { role: 'transferFrom', label: 'Transferencias: desde' },
  { role: 'transferTo', label: 'Transferencias: hacia' },
];

export function DefaultAccountsModal({ accounts, onSelect, onClose, desktop }: DefaultAccountsModalProps) {
  const from = findDefaultAccount(accounts, 'transferFrom');
  return (
    <SheetOverlay onClose={onClose} desktop={desktop}>
      <div className="px-5 pt-4 pb-1 flex items-center justify-between">
        <p className="text-lg font-semibold font-display" style={{ color: COLORS.text }}>Cuentas predeterminadas</p>
        <button onClick={onClose} aria-label="Cerrar" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ backgroundColor: COLORS.surfaceAlt }}>
          <X size={15} style={{ color: COLORS.textMuted }} />
        </button>
      </div>
      <div className="px-5 mt-2 pb-6">
        <p className="text-xs leading-relaxed" style={{ color: COLORS.textMuted }}>
          La cuenta que elijas saldrá primero y ya seleccionada al registrar un movimiento. Siempre puedes cambiarla ahí mismo.
        </p>
        {accounts.length === 0 ? (
          <p className="text-xs mt-4" style={{ color: COLORS.textFaint }}>Aún no tienes cuentas. Agrega una en la pestaña Cuentas.</p>
        ) : ROLES.map(({ role, label }) => {
          const selected = findDefaultAccount(accounts, role);
          // Igual que en el formulario: el destino no ofrece la cuenta de origen.
          const options = role === 'transferTo' ? accounts.filter(a => a !== from) : accounts;
          return (
            <div key={role} role="group" aria-label={label} className="mt-5">
              <div className="flex items-center justify-between gap-3 mb-2">
                <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: COLORS.textMuted }}>{label}</p>
                {selected ? (
                  <button onClick={() => onSelect(role, null)} className="text-xs font-medium shrink-0" style={{ color: COLORS.accent }}>Quitar</button>
                ) : (
                  <span className="text-xs shrink-0" style={{ color: COLORS.textFaint }}>Sin elegir</span>
                )}
              </div>
              {options.length === 0 ? (
                <p className="text-xs" style={{ color: COLORS.textFaint }}>Necesitas al menos otra cuenta para transferir.</p>
              ) : (
                <AccountChips accounts={options} value={selected?.id ?? null} onSelect={(id) => onSelect(role, id)} />
              )}
            </div>
          );
        })}
      </div>
    </SheetOverlay>
  );
}
