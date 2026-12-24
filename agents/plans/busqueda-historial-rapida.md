# Plan: Búsqueda del historial rápida y con autocompletado propio

> Implementa [tasks/busqueda-historial-rapida.md](../../tasks/busqueda-historial-rapida.md). Reemplaza la parte del `<datalist>` de [buscador-historial.md](buscador-historial.md) y [limite-autocomplete-busqueda-historial.md](limite-autocomplete-busqueda-historial.md).

## Dónde se iba el tiempo

Medido con 5,000 movimientos sintéticos, en escritorio y con `npm run dev` (en un teléfono es varias veces más):

| Al escribir "t" (2,391 coincidencias) | Antes | Después |
| --- | --- | --- |
| Filtrar | 4 ms | igual |
| Agrupar por día | ~175 ms | solo las 50 que se pintan |
| Bloqueo del input por la tecla | ~860 ms | ~3 ms |
| Lista actualizada | (lo mismo) | ~25 ms |

**Filtrar no era el problema**, así que no hay índice de búsqueda ni texto normalizado en caché: complicarían el dominio para ahorrar 4 ms. Lo caro era pintar miles de filas y llamar a `toLocaleDateString` por cada movimiento.

## Diseño

- **Pintar por partes.** `HistoryContainer` guarda cuántos se muestran (`PAGE_SIZE = 50`) junto a la clave de los filtros a los que corresponde; si la clave cambia, vuelve a 50 sin necesidad de un efecto. Editar un movimiento no recorta lo desplegado. Aplica a todo el historial, no solo al buscar ("Ver todo el tiempo" tenía el mismo problema).
- **`groupByDate(list, limit)`** ordena todo, corta y solo entonces agrupa; además formatea la fecha una vez por día.
- **`HistoryList`** (en `memo`, compartida por móvil y escritorio) trae el botón "Mostrar más (N)", que un `IntersectionObserver` dispara 600px antes de llegar. El `root` es el contenedor `.hilo-scroll`: con el viewport como `root`, el margen no cuenta.
- **`useDeferredValue`** sobre la búsqueda: React pinta primero la letra y luego la lista, y abandona resultados que ya no sirven. Por eso la vista recibe `searchQuery` (lo escrito) y `listQuery` (a lo que corresponde la lista).
- **`HistorySearchBox`**: input + lista propia, patrón combobox de ARIA. Flechas, Enter y Escape (que con la lista abierta solo la cierra, no borra lo escrito).
- **`matchSuggestions(candidates, q)`**: hasta 6; primero las que empiezan igual, luego las que tienen una palabra que empieza igual, luego las que lo contienen; dentro de cada nivel, la más reciente. Los candidatos son `computeHistorySuggestions(..., Infinity)`: esa función no cambió (la suite de regresión la fija), solo se le quitó el tope al llamarla.

## Fuera de alcance

El `<datalist>` de "¿quién pagó?" en `PaymentSplitEditor` se queda: es una lista corta de nombres y no tiene nada que ver con la búsqueda.

## Verificación

`npm test`, `npm run typecheck`, `npm run build`, y en el navegador (375px y escritorio) con 5,000 movimientos: medición de arriba, elegir sugerencias con teclado y con clic, y desplazarse hasta el final de una búsqueda de 321 resultados.
