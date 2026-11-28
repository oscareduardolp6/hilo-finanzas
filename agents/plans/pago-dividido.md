# Plan: Pago dividido de un ticket (vales + TDC + otra persona)

Implementa [tasks/pago-dividido.md](../../tasks/pago-dividido.md). **Estado: implementado.** Lo que cambió respecto al plan original está en "Ajustes al implementar", al final.

## Contexto

Un mismo ticket del súper se paga con varias cosas: una parte con **vales de despensa**, otra con la **TDC** (que el usuario registra como *transferencia marcada como gasto*), y a veces **la novia paga una parte**. Hoy un movimiento resta su monto completo de UNA cuenta, así que no hay forma de registrar el ticket completo ("cuánto gastamos en súper") y a la vez saber con qué se pagó qué. Además, asignar a mano qué productos suman exactamente lo pagado con vales es tedioso o imposible (no da exacto).

Objetivo: al registrar un gasto (con o sin desglose) poder **dividir el pago** en varios pagos, y con desglose **repartir automáticamente los productos** a cada pago; si ninguna combinación da exacto, **se parte un producto** entre dos pagos para cuadrar al centavo.

Decisiones del usuario:
- La parte de otra persona **cuenta como gasto** (categoría y "Gastos del mes") pero **no toca ningún saldo**. Se registra como pagador "Otra persona" con nombre, no como cuenta.
- Sin combinación exacta → **partir un producto**.
- La TDC se registra como **transferencia marcada como gasto** → el pago dividido debe funcionar también ahí.

## Modelo: un grupo de movimientos ligados (no un campo `payments` en un solo movimiento)

Un ticket dividido se guarda como **N movimientos normales** ("piernas") que comparten un `split.groupId`:
- **Pierna principal** = el formulario de siempre (gasto desde una cuenta, o transferencia marcada como gasto desde→hacia). Absorbe el resto: `total − Σ pagos extra`, más los descuentos y el "Sin especificar".
- **Piernas extra** = siempre `expense`: desde una cuenta (vales) o pagadas por otra persona (`paidBy`, `accountId: ''`).
- Cada pierna lleva **su parte del desglose** (los productos que pagó), así que `computeCategoryPortions`, totales del dashboard, filtro por categoría/cuenta del historial, búsqueda, saldos y MSI funcionan **sin cambios**. Un producto partido aparece en dos piernas con el mismo `item.id` y montos parciales.

Por qué así: con un solo movimiento + `payments[]` habría que reescribir saldo, evolución, filtro por cuenta, fila del historial y mezclar semánticas de gasto/transferencia en un mismo registro. Con piernas, versiones viejas de la app ven movimientos válidos (compatibilidad hacia atrás, ver CLAUDE.md).

### Tipos nuevos (todos opcionales) — `src/shared/domain/types.ts`
```ts
export type SplitLink = { groupId: string; role: 'main' | 'extra' };
ExpenseTransaction  += { paidBy?: string | null; split?: SplitLink | null }   // paidBy ⇒ accountId ''
TransferTransaction += { split?: SplitLink | null }
```
Lectores laxos en `src/shared/domain/split.ts` (shared porque los usa `TransactionRow`): `getSplit(t)`, `isPaidByOther(t)`.

### Borrador del formulario — `src/features/transactions/domain/form.ts`
```ts
payments?: PaymentDraft[] | null   // null = sin dividir
PaymentDraft = { id; kind: 'account' | 'person'; accountId: string | null; payerName: string;
                 amount: string; items: { itemId: string; amount: number | null }[] } // null = el producto completo
```
`id` del pago = id de su pierna (al editar se siembra con el id existente; al agregar, `deps.idGenerator('txn')`). Guardar "producto completo" como `null` (y no su monto) hace que editar el monto del producto no deje la asignación desfasada.

## Dominio puro — nuevo `src/features/transactions/domain/split-payment.ts`
- `autoAllocate(targetCents, candidates[{itemId, cents}])` → subset-sum 0/1 en centavos (DP con `Int32Array` de "qué producto alcanzó esta suma", reconstrucción por cadena de índices decrecientes). Toma la mayor suma ≤ objetivo; si queda hueco `g > 0`, parte el **producto no usado más chico con monto > g** (existe siempre por maximalidad: si todos los no usados fueran ≤ g, sumar uno daría una suma alcanzable mayor). Si los productos no alcanzan, los toma todos y lo faltante queda "sin asignar". Tope de seguridad (p. ej. objetivo > $20,000) → fallback greedy.
- `allocatePayment(form, paymentId)` → limpia las asignaciones de ese pago; candidatos = lo disponible de cada producto tras lo asignado a OTROS pagos extra; corre `autoAllocate`.
- `assignItem(payments, itemId, paymentId | null)` → asignación manual de un producto completo (null = pago principal); lo quita de los demás.
- `computeSplitSummary(amount, breakdown, payments)` → `mainAmount`, por pago `assigned`/`unassigned`, y `isValid`: principal > 0, cada extra > 0 con cuenta o nombre, asignado ≤ monto en cada pago, y el "sin especificar" de la pierna principal ≥ 0 (lo no asignado de los extras sale del "Sin especificar" global).
- `explodeSplit(formType, draft, today)` → `{ main: NewTransaction, extras: (NewTransaction & {id})[] }` reutilizando `toTransaction` para la principal y `draftToBreakdown` (breakdown `null` si una pierna queda sin renglones). Piernas extra copian fecha, descripción, tienda y categoría padre.
- `implodeSplit(legs)` → `TransactionFormDraft`: total = Σ montos, desglose = renglones fusionados por `id` (montos sumados), descuentos de la principal, `payments` desde las extras.

Cuadre por pierna (por qué el desglose sigue cuadrando): si los extras cubren exactamente su monto con productos, la principal queda con `amount = T − ΣV`, productos `Σitems − ΣV`, y su "sin especificar" = `T − Σitems + D` = el "sin especificar" global. Lo que un extra deje sin asignar sale de ahí, por eso la validación pide que el de la principal no quede negativo.

Mantenimiento del borrador: quitar un producto quita sus asignaciones; apagar el desglose vacía `items` de los pagos; activar MSI limpia `payments` (como hoy limpia `breakdown`); `switchFormType` gasto↔transferencia conserva `payments` igual que `breakdown`.

## Aplicación y store
- `application/breakdown-lines.ts` (o hermano `split-lines.ts`): `appendPayment(form)` — ReaderIO, id por `deps.idGenerator('txn')`.
- `application/save-transaction.ts`: si `payload.payments?.length`, explota en piernas con `groupId` nuevo (o el existente al editar). Al editar: actualiza principal (conserva `createdAt`), actualiza/crea extras por id, **borra con lápida** las piernas del grupo que ya no están; si se quitaron todos los pagos, la principal queda con `split: null`. `SaveTransactionResult` gana `tombstones`. Toasts sin cambiar (son contrato de los tests de integración).
- `application/delete-transaction.ts`: borrar una pierna borra todo el grupo (una lápida por pierna).
- `store/transactions-slice.ts`: `openEditSheet(txn)` con `split` → junta el grupo, `editingId` = principal, form = `implodeSplit`. Nuevas acciones `addPayment()`, `autoAllocatePayment(id)` (puros vía `set({ form })`). `saveTransaction` también hace `set` de `tombstones`.

## Lecturas que cambian
- `evolution/domain/series.ts` `balanceDelta`: gasto con `paidBy` → 0.
- `accounts/domain/balance.ts`: sin cambio (`accountId ''` no casa con ninguna cuenta); test que lo fija.
- `dashboard/domain/totals.ts`: sin cambio — la parte de la otra persona suma al gasto (decisión del usuario); test que lo fija.
- `shared/ui/transaction-row.tsx`: en lugar de la cuenta, "Pagó {nombre}" si `paidBy`; insignia `SplitBadge` ("Pago dividido") en cada pierna.
- `computeKnownPayers(transactions)` en `transactions/domain/queries.ts` para sugerir nombres (datalist), como `computeKnownStores`.

## UI
- Nuevo `ui/components/PaymentSplitEditor.tsx` (renderizado): toggle "Dividir el pago" en `AddTransactionSheet.tsx` (mismas condiciones que `breakdownAllowed`). Muestra la fila **Principal** (cuenta o desde→hacia, monto calculado, solo lectura), una tarjeta por pago extra (chips de cuentas + "Otra persona" con input de nombre, monto, "Asignado $X de $Y · Sin asignar $Z", botón **"Repartir productos"** cuando hay desglose, quitar), y "+ Agregar pago".
- `BreakdownEditor.tsx`: con pagos, cada concepto abierto muestra chips "Pagado con: Principal · Vales · Ana" (asignación manual); el encabezado del concepto muestra el pagador o "Vales $20 · Principal $25" si está partido.
- `isValid` de la hoja añade `computeSplitSummary(...).isValid`; mensajes `role="alert"` en el editor. Confirmación de borrado dice "y sus N pagos" cuando hay grupo.
- `ui/containers/AddTransactionContainer.tsx`: liga `addPayment`, `autoAllocatePayment`, `knownPayers`.

## Documentación al terminar
- Flip de `status` en `tasks/pago-dividido.md` y en la tabla de `tasks/README.md`.
- Actualizar este plan con lo que haya cambiado.
- `CLAUDE.md` "Domain model": `paidBy`, `split` y la regla "un ticket dividido = piernas ligadas".

## Fuera de alcance
- Agrupar las piernas en una sola fila en historial/Inicio (de entrada cada pierna es su fila con insignia).
- Que el OCR detecte en el ticket el pago con vales.
- Preferir productos "de despensa" al repartir en vales.

## Verificación
1. Tests nuevos:
   - `domain/split-payment.test.ts`: exacto; sin exacto parte un producto y cuadra al centavo; productos insuficientes; respeta asignaciones manuales de otro pago; `explode`→`implode` ida y vuelta; validaciones del resumen.
   - `application/save-transaction.test.ts`: alta crea N piernas con mismo `groupId`; editar quitando un pago deja lápida; borrar una pierna borra el grupo.
   - `balance`/`series`/`totals`: pierna de otra persona no mueve saldos ni la evolución, pero sí suma a la categoría.
   - `ui/add-transaction.test.tsx` (con `renderFeature`): dividir, agregar pago Vales, "Repartir productos", guardar → piernas; reabrir desde una pierna extra reconstruye el formulario.
2. `npm test` (los 190 de regresión intactos) y `npm run typecheck`.
3. Preview: ticket de súper desglosado, pago Vales $X → repartir → ver producto partido; pago "Ana"; principal como transferencia marcada como gasto; revisar saldos, dona de Inicio e historial filtrando por la cuenta de vales. Móvil y escritorio.

## Ajustes al implementar
- **`BreakdownItem.order`** (nuevo, opcional): las piernas guardan la posición de cada concepto en el ticket completo. Sin él, al reabrir los conceptos salían reordenados (primero los del principal). Solo lo escribe `explodeSplit`; al quitar la división desaparece solo.
- **`findSplitGroup`** es la única definición de "este movimiento es parte de un ticket": la usan abrir, guardar, borrar y la confirmación de borrado. Devuelve `null` si no hay una pierna principal que admita pagos extra (una versión vieja pudo borrarla, ligarla a MSI o quitarle el tag de gasto); entonces cada pierna se abre y se borra como movimiento suelto, y al guardarla pierde `split`/`paidBy`.
- **`isPaidByOther`** exige `paidBy` **y** `accountId` vacío: si una versión vieja le asigna cuenta, saldos y evolución coinciden en restarla.
- `split`/`paidBy` solo se escriben cuando hacen falta: un movimiento sin dividir conserva la forma de antes; uno que deja de estarlo guarda `null`.
- La validación suma un caso: ningún concepto puede tener asignado más de lo que cuesta (pasa si se baja su monto después de repartir).
- `appendPayment` quedó en `application/split-lines.ts`; `computeItemShares` y `prunePayments` en `domain/split-payment.ts`.
- La confirmación de borrado dice "y su otro pago" / "y sus otros N pagos".
- **Aviso antes de borrar al guardar:** si guardar eliminaría pagos extra ya guardados (se quitó uno, se apagó la división, se ligó a MSI o se desmarcó "Marcar como gasto"), la hoja los enumera y pide "Guardar y eliminar". `findRemovedExtras` (`domain/split-payment.ts`) decide cuáles, y la usan la hoja y `save-transaction`.
