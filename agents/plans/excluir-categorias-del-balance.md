# Plan: excluir categorías del balance general

Implementa [tasks/excluir-categorias-del-balance.md](../../tasks/excluir-categorias-del-balance.md). **Estado: implementada.**

> Este plan es una foto del enfoque al momento de escribirlo. Si la implementación se desvía, o un cambio posterior toca el código que describe, **actualiza este archivo en el mismo cambio** (ver "Keeping specs and plans in sync with the code" en CLAUDE.md).

## Context

El usuario paga casi todo con la TDC y, en el momento, transfiere ese importe a una cuenta con rendimiento marcando la transferencia como gasto (`taggedAsExpense`). Ahí queda registrado el gasto real, por categoría. A fin de mes paga la TDC y registra ese pago como otro movimiento de gasto, así que Inicio cuenta $20,000 donde hubo $10,000.

Solución: una marca por categoría, "excluida del balance". El usuario crea a mano su categoría "Pago TDC" y la marca.

**Qué es "balance general" aquí.** Los únicos totales de gasto/ingreso de la app salen de [totals.ts](../../src/features/dashboard/domain/totals.ts) y se pintan en Inicio: `computeTotalIncome`, `computeTotalExpense` y `computeCategoryTotals` (la dona). Historial no suma nada; Cuentas, Evolución y el "Saldo total" son saldos.

## Diseño

### Dato

En [types.ts](../../src/shared/domain/types.ts), `Category` gana:

```ts
/** No cuenta en los totales de gasto/ingreso de Inicio (sí en los saldos).
 *  Ausente en registros viejos = `false`. */
excludeFromTotals?: boolean;
```

Vive en la categoría, así que viaja solo con ella: Firestore, IndexedDB del modo local, respaldo `.json`, restauración y respaldo por correo guardan el objeto completo. No hay colección nueva ni migración. No tocar `export-payload.ts`.

### Cálculo (`dashboard/domain/totals.ts`)

La exclusión es **por porción**, no por movimiento: un ticket desglosado puede tener renglones en una categoría excluida y otros no. Se usa `computeCategoryPortions`, que ya cubre gasto, transferencia marcada como gasto, desglose y descuentos. Las piernas de un pago dividido y lo pagado por otra persona son movimientos normales y no necesitan caso especial.

Un helper local: `excludedCategoryIds(categories)` devuelve el `Set` de ids con `excludeFromTotals`.

- `computeTotalExpense(periodTransactions, categories: Category[] = [])`. El segundo parámetro tiene default porque `test/unit/domain.test.js` llama con uno y esa suite no se edita. Se sigue partiendo de `t.amount` (una transferencia marcada como gasto **sin** categoría debe seguir contando) y se le resta lo que caiga en categorías excluidas:

```ts
const excludedPart = computeCategoryPortions(t)
  .reduce((s, p) => (p.categoryId && excluded.has(p.categoryId) ? s + p.amount : s), 0);
if (!excludedPart) return s + t.amount;
const counted = t.amount - excludedPart;
// Sin esto, un residuo de coma flotante puede pintar "-$0.00".
return Math.abs(counted) < 0.005 ? s : s + counted;
```

  El filtro actual (gasto, o transferencia con `taggedAsExpense`) se queda como está.

- `computeTotalIncome(periodTransactions, categories: Category[] = [])`: descarta los `income` cuya `categoryId` esté excluida.
- `computeCategoryTotals`: **sin cambio de firma** (ya recibe `categories`). Salta las porciones de categorías excluidas al acumular.

Sin ninguna categoría excluida, las tres funciones deben devolver exactamente lo mismo que hoy.

Caso raro aceptado: un descuento sigue a su categoría (`categoryId: null` hereda la del movimiento). Si la del movimiento está excluida y los renglones no, el descuento se va con la excluida y el total cuenta los renglones a precio de lista, igual que la dona. No se prorratea.

En [HomeContainer.tsx](../../src/features/dashboard/ui/containers/HomeContainer.tsx): pasar `categories` a `computeTotalIncome` y `computeTotalExpense` y añadirlo a las dependencias de sus `useMemo`. `HomeView` y `HomeViewDesktop` no cambian.

Nota: la dona vacía dice "Aún no hay gastos este mes" también cuando lo único del mes está excluido. Se deja así.

### Marcar la categoría (feature `categories`)

Caso de uso nuevo `src/features/categories/application/set-category-exclusion.ts`, `ReaderIO` porque necesita reloj:

```ts
export const setCategoryExclusion =
  (categories: Category[], id: string, excluded: boolean): ReaderIO<Deps, Category[]> =>
  (deps) =>
  () =>
    categories.map(c => (c.id === id ? { ...c, excludeFromTotals: excluded, updatedAt: deps.clock() } : c));
```

En [categories-slice.ts](../../src/features/categories/store/categories-slice.ts): acción `setCategoryExcluded(id, excluded)`, que corre el caso de uso con `runRIO` y hace `set({ categories })`. Sin toast: el interruptor ya es la respuesta. La suscripción de [persistence.ts](../../src/app/persistence.ts) guarda sola.

### UI

La feature `categories` estrena `ui/`, con el mismo reparto que `benefits` ([BenefitsContainer.tsx](../../src/features/benefits/ui/containers/BenefitsContainer.tsx) es el patrón: container que no pinta nada si está cerrado, y componente sin store):

- `ui/containers/ExcludedCategoriesContainer.tsx`: lee `exclusionsModalOpen`, `categories`, `setCategoryExcluded` y `setExclusionsModalOpen`; reenvía `desktop`.
- `ui/components/ExcludedCategoriesModal.tsx`: `SheetOverlay` con encabezado y botón de cerrar como en [SettingsModal.tsx](../../src/features/settings/ui/components/SettingsModal.tsx) (aquí con `aria-label="Cerrar"`).
  - Título: "Excluir del balance".
  - Texto: "Lo que marques aquí no suma en Gastos, Ingresos ni en la gráfica por categoría. Los saldos de tus cuentas no cambian."
  - Dos bloques, "Gastos" e "Ingresos", según `category.type`; un bloque sin categorías no se pinta. Cada fila es un botón con `role="switch"` y `aria-checked`, con ícono (`IconFor`), nombre y el mismo interruptor visual que "marcar como gasto" en [AddTransactionSheet.tsx](../../src/features/transactions/ui/components/AddTransactionSheet.tsx).

Cableado:

- [ui-slice.ts](../../src/app/store/ui-slice.ts): campo `exclusionsModalOpen` (efímero, `false`) y `setExclusionsModalOpen`.
- [settings-actions-slice.ts](../../src/features/settings/store/settings-actions-slice.ts): `SettingsTool` gana `'exclusions'`, y `openFromSettings` pone `exclusionsModalOpen`.
- `SettingsModal` / [SettingsContainer.tsx](../../src/features/settings/ui/containers/SettingsContainer.tsx): botón "Categorías excluidas del balance" (ícono `Ban` de lucide) junto a "Beneficios y promociones", prop `onOpenExclusions`.
- [Shells.tsx](../../src/app/ui/Shells.tsx): montar `<ExcludedCategoriesContainer desktop={desktop} />` dentro de `<Sheets/>`; con eso aparece en los dos árboles.

No se añade la marca al alta inline de `CategoryPicker`, ni se cambia el texto "Sobre la trazabilidad" de Ajustes.

## Pasos

1. **Tests primero** (deben fallar antes del cambio):
   - [totals.test.ts](../../src/features/dashboard/domain/totals.test.ts):
     - El caso del usuario: transferencia marcada como gasto de 10,000 en una categoría normal + gasto de 10,000 en "Pago TDC" excluida → total 10,000 y la dona solo con la primera.
     - Transferencia marcada como gasto con categoría excluida no cuenta; sin categoría sí cuenta.
     - Desglose con un renglón en categoría excluida: se resta solo ese renglón, con y sin descuento, y el total cuadra con la suma de la dona.
     - Un movimiento desglosado del todo excluido da exactamente `0`.
     - Ingreso en categoría excluida no suma.
   - `src/features/categories/application/set-category-exclusion.test.ts`: marca y desmarca, sella `updatedAt` y no toca las demás (mirar [save-account.test.ts](../../src/features/accounts/application/save-account.test.ts) para montar `Deps`).
   - [dashboard.test.tsx](../../src/features/dashboard/ui/dashboard.test.tsx): con `ropa` excluida, la leyenda es `['Comida100%$100.00']`, no aparece `$400.00`, "Saldo total" sigue en `$6,100.00` y el movimiento "Tenis" sigue en recientes.
   - `src/features/categories/ui/excluded-categories.test.tsx` con `renderFeature`: abrir con `setExclusionsModalOpen(true)`, pulsar el interruptor, revisar `aria-checked` y `store.getState().categories`; volver a pulsar.
   - [settings.test.tsx](../../src/features/settings/ui/settings.test.tsx): agregar `['Categorías excluidas del balance', 'exclusionsModalOpen']` al `it.each` de "abrir otras hojas".
2. Tipo y cálculo (`types.ts`, `totals.ts`, `HomeContainer.tsx`).
3. Caso de uso y acción.
4. UI y cableado.
5. `npm test` y `npm run typecheck`. La suite de regresión (`test/`) debe pasar sin editarse.
6. Documentación (abajo).

## Archivos tocados

Código:

- `src/shared/domain/types.ts`
- `src/features/dashboard/domain/totals.ts`, `ui/containers/HomeContainer.tsx`
- `src/features/categories/application/set-category-exclusion.ts` (nuevo), `store/categories-slice.ts`, `ui/containers/ExcludedCategoriesContainer.tsx` (nuevo), `ui/components/ExcludedCategoriesModal.tsx` (nuevo)
- `src/features/settings/store/settings-actions-slice.ts`, `ui/components/SettingsModal.tsx`, `ui/containers/SettingsContainer.tsx`
- `src/app/store/ui-slice.ts`, `src/app/ui/Shells.tsx`
- El comentario de cabecera de `categories-slice.ts` y `create-category.ts` ("las categorías no tienen pantalla propia"): ajustarlo, ahora hay una hoja para la marca.

Documentación:

- [tasks/excluir-categorias-del-balance.md](../../tasks/excluir-categorias-del-balance.md): `status: implementada`.
- [tasks/README.md](../../tasks/README.md): estado en la tabla.
- [CLAUDE.md](../../CLAUDE.md): en "Domain model", añadir `excludeFromTotals?` a **Categories** y decir que afecta los totales de Inicio, no los saldos.
- Este plan: estado y desviaciones, si las hay.

## Verificación

- `npm test` y `npm run typecheck`.
- En el servidor de desarrollo (en modo local, sin iniciar sesión, para no tocar datos reales; sin `.env.local` basta un `.env.development.local` temporal con valores `VITE_FIREBASE_*` ficticios): crear la categoría "Pago TDC", registrar una transferencia marcada como gasto y un gasto en "Pago TDC", marcarla en Ajustes y comprobar que "Gastos" y la dona bajan y el "Saldo total" no cambia. Recargar: la marca sigue. Repetir la vista a ≥ 1024px.
- Si aparece un export inexistente o "two copies of React" con los tests en verde, es el service worker sirviendo módulos viejos.
