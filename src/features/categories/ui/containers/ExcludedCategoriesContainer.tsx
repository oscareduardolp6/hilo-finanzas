/* Componente de LÓGICA de la hoja "Excluir del balance", que se abre desde
   Ajustes. */

import { useHiloStore } from '../../../../app/store-context';
import { ExcludedCategoriesModal } from '../components/ExcludedCategoriesModal';

export type ExcludedCategoriesContainerProps = {
  desktop?: boolean;
};

export function ExcludedCategoriesContainer({ desktop }: ExcludedCategoriesContainerProps) {
  const open = useHiloStore((s) => s.exclusionsModalOpen);
  const categories = useHiloStore((s) => s.categories);
  const setCategoryExcluded = useHiloStore((s) => s.setCategoryExcluded);
  const setOpen = useHiloStore((s) => s.setExclusionsModalOpen);
  if (!open) return null;

  return (
    <ExcludedCategoriesModal
      categories={categories}
      onToggle={setCategoryExcluded}
      onClose={() => setOpen(false)}
      desktop={desktop}
    />
  );
}
