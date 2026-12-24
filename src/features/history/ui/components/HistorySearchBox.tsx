/* El buscador del historial con su autocompletado, el mismo en móvil y
   escritorio.

   La lista es propia y no un `<datalist>`: el nativo no se puede ordenar ni
   estilizar, no ignora acentos y cada navegador lo pinta a su manera. Sigue el
   patrón "combobox" de ARIA: el foco nunca sale del input, las flechas mueven la
   opción activa. */

import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import { COLORS } from '../../../../shared/design/tokens';

export type HistorySearchBoxProps = {
  value: string;
  onChange: (value: string) => void;
  /** Las que tocan para lo que se lleva escrito, ya filtradas y ordenadas. */
  suggestions: string[];
  className?: string;
};

export function HistorySearchBox({ value, onChange, suggestions, className = '' }: HistorySearchBoxProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  /** La opción marcada con las flechas; -1 = ninguna. */
  const [active, setActive] = useState(-1);

  const visible = open && suggestions.length > 0;

  const change = (next: string, keepOpen: boolean) => {
    onChange(next);
    setOpen(keepOpen);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = suggestions.length;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n > 0) {
      e.preventDefault();
      setOpen(true);
      // -1 es una parada más del recorrido: volver a lo que se escribió.
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive(i => ((visible ? i : -1) + 1 + step + n + 1) % (n + 1) - 1);
    } else if (e.key === 'Enter') {
      const chosen = visible ? suggestions[active] : undefined;
      if (chosen !== undefined) change(chosen, false);
      else setOpen(false);
    } else if (e.key === 'Escape' && visible) {
      // El Escape nativo de `type="search"` borra lo escrito; con la lista
      // abierta solo debe cerrarla.
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className={`relative ${className}`}>
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: COLORS.textMuted }} />
      <input
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={listId}
        aria-activedescendant={visible && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        enterKeyHint="search"
        value={value}
        onChange={e => change(e.target.value, true)}
        onKeyDown={onKeyDown}
        onBlur={() => { setOpen(false); setActive(-1); }}
        placeholder="Buscar en el historial…"
        className="w-full pl-9 pr-9 py-2 rounded-xl text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
        style={{ backgroundColor: COLORS.surfaceAlt, color: COLORS.text, border: `1px solid ${COLORS.border}` }}
      />
      {value && (
        <button onClick={() => change('', false)} aria-label="Limpiar búsqueda" className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center" style={{ color: COLORS.textMuted }}>
          <X size={14} />
        </button>
      )}
      {visible && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Sugerencias"
          className="absolute left-0 right-0 top-full mt-1 z-10 rounded-xl overflow-hidden shadow-lg"
          style={{ backgroundColor: COLORS.surfaceAlt, border: `1px solid ${COLORS.borderStrong}` }}
        >
          {suggestions.map((s, i) => (
            <li
              key={s}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // Sin esto el input pierde el foco antes del click y la lista se
              // cierra sin haber elegido nada.
              onMouseDown={e => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => change(s, false)}
              className="px-3 py-2.5 text-sm truncate cursor-pointer"
              style={{ backgroundColor: i === active ? COLORS.accentSoft : 'transparent', color: COLORS.text }}
            >
              {s}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
