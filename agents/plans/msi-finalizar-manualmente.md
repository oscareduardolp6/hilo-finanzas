# Plan: finalizar manualmente un plan de MSI

Implementa [tasks/msi-finalizar-manualmente.md](../../tasks/msi-finalizar-manualmente.md). **Estado: implementada.**

> Este plan es una foto del enfoque al momento de escribirlo. Si la implementación se desvía, o un cambio posterior toca el código que describe, **actualiza este archivo en el mismo cambio** (ver "Keeping specs and plans in sync with the code" en CLAUDE.md).

## Context

A la suma de los abonos de un plan a veces le faltan centavos para llegar al `totalAmount`, y el plan se queda para siempre entre los activos. Hace falta poder darlo por pagado a mano.

Las dudas abiertas de la tarea se resolvieron con lo que ella misma proponía:

- La acción se ofrece siempre que el plan siga activo, sin umbral de "casi pagado"; la confirmación basta.
- Un abono posterior se sigue sumando y no reabre el plan.
- El detalle dice con cuánto sin registrar se finalizó.
- Editar el plan conserva la finalización.

## Diseño

- **Dato:** `InstallmentPlan.completedAt?: number | null` (epoch en ms). Ausente o `null` = no finalizado a mano. Viaja dentro del plan, así que Firestore, IndexedDB y los respaldos no cambian. Reabrir escribe `null`, no `undefined`, que Firestore rechaza.
- **Dominio** ([progress.ts](../../src/features/installments/domain/progress.ts)): `isPaidOff` es `true` si hay `completedAt` o si los abonos cubren el total. `paid`, `remaining` y `pct` siguen siendo los reales. Inicio, la pestaña MSI y `InstallmentPlanPicker` ya leían `isPaidOff`, así que no cambian. `isClosedShort(plan, progress)` dice si está liquidado *solo* por la finalización manual.
- **Caso de uso** ([set-plan-completed.ts](../../src/features/installments/application/set-plan-completed.ts)): `setPlanCompleted(plans, id, completed)`, un `ReaderIO` porque necesita reloj. No crea movimientos.
- **Slice:** la acción `setPlanCompleted` no cierra el modal, para no perder cambios sin guardar del formulario; por eso también refresca `editingPlan`, que es una copia del plan.
- **UI:** en el recuadro de progreso de `MsiPlanModal`, "Marcar como pagado" con confirmación inline, o "Reabrir plan" si `closedShort`. La barra de un plan liquidado se pinta llena, en el modal y en `MsiPlanCard`. La tarjeta no lleva la acción: es toda ella un botón que abre el modal.

## Archivos tocados

- `src/shared/domain/types.ts`, `src/shared/ui/msi-plan-card.tsx`
- `src/features/installments/`: `domain/progress.ts`, `application/set-plan-completed.ts` (nuevo), `store/installments-slice.ts`, `ui/components/MsiPlanModal.tsx`, `ui/containers/MsiPlanFormContainer.tsx`
- Tests: `domain/progress.test.ts` (nuevo), `ui/installments.test.tsx`
- `CLAUDE.md`, `tasks/msi-finalizar-manualmente.md`, `tasks/README.md`

## Verificación

- `npm test` y `npm run typecheck`.
- En el servidor de desarrollo, en modo local: finalizar un plan con faltante, comprobar que pasa a "Ya pagados" y sale de Inicio, recargar (la marca sigue) y reabrirlo.
