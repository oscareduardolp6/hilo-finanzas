/* Componente de RENDERIZADO: un interruptor por categoría para sacarla de los
   totales de Inicio. */

import { X } from 'lucide-react';
import { IconFor } from '../../../../shared/design/icons';
import { COLORS } from '../../../../shared/design/tokens';
import type { Category, CategoryType } from '../../../../shared/domain/types';
import { SheetOverlay } from '../../../../shared/ui/sheet-overlay';

export type ExcludedCategoriesModalProps = {
  categories: Category[];
  onToggle: (id: string, excluded: boolean) => void;
  onClose: () => void;
  desktop?: boolean;
};

const GROUPS: { type: CategoryType; label: string }[] = [
  { type: 'expense', label: 'Gastos' },
  { type: 'income', label: 'Ingresos' },
];

export function ExcludedCategoriesModal({ categories, onToggle, onClose, desktop }: ExcludedCategoriesModalProps) {
  return (
    <SheetOverlay onClose={onClose} desktop={desktop}>
      <div className="px-5 pt-4 pb-1 flex items-center justify-between">
        <p className="text-lg font-semibold font-display" style={{ color: COLORS.text }}>Excluir del balance</p>
        <button onClick={onClose} aria-label="Cerrar" className="w-8 h-8 rounded-full flex items-center justify-center" style={{ backgroundColor: COLORS.surfaceAlt }}>
          <X size={15} style={{ color: COLORS.textMuted }} />
        </button>
      </div>
      <div className="px-5 mt-2 pb-6">
        <p className="text-xs leading-relaxed" style={{ color: COLORS.textMuted }}>
          Lo que marques aquí no suma en Gastos, Ingresos ni en la gráfica por categoría. Los saldos de tus cuentas no cambian.
        </p>
        {GROUPS.map(({ type, label }) => {
          const group = categories.filter(c => c.type === type);
          if (group.length === 0) return null;
          return (
            <div key={type} role="group" aria-label={label} className="mt-4">
              <p className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: COLORS.textMuted }}>{label}</p>
              <div className="space-y-2">
                {group.map(c => <ExclusionRow key={c.id} category={c} onToggle={onToggle} />)}
              </div>
            </div>
          );
        })}
      </div>
    </SheetOverlay>
  );
}

function ExclusionRow({ category, onToggle }: { category: Category; onToggle: (id: string, excluded: boolean) => void }) {
  const excluded = !!category.excludeFromTotals;
  const Icon = IconFor(category.icon);
  return (
    <button
      role="switch"
      aria-checked={excluded}
      onClick={() => onToggle(category.id, !excluded)}
      className="w-full flex items-center justify-between gap-3 p-3 rounded-xl"
      style={{ backgroundColor: COLORS.surfaceAlt }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <Icon size={16} className="shrink-0" style={{ color: category.color }} />
        <span className="text-sm font-medium truncate" style={{ color: COLORS.text }}>{category.name}</span>
      </div>
      <div className="w-10 h-6 rounded-full relative transition-colors shrink-0" style={{ backgroundColor: excluded ? COLORS.accent : COLORS.border }}>
        <div className="w-5 h-5 rounded-full absolute top-0.5 transition-all" style={{ backgroundColor: COLORS.bg, left: excluded ? 18 : 2 }} />
      </div>
    </button>
  );
}
