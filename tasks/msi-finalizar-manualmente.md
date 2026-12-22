---
status: implementada
priority: 18
---

# Finalizar manualmente un plan de MSI

Poder marcar un plan de meses sin intereses como **liquidado** a mano, aunque la suma de sus abonos no llegue exactamente al `totalAmount`.

## Problema que resuelve

Con los planes MSI la suma de los pagos registrados a veces queda un poco por debajo del total (redondeos del banco, centavos de diferencia entre mensualidades, un último pago que se registró por el monto "redondo"). Para fines prácticos el plan ya está pagado, pero `computePlanProgress` ([src/features/installments/domain/progress.ts](../src/features/installments/domain/progress.ts)) lo sigue viendo como activo porque `isPaidOff` exige `paid >= totalAmount - 0.005`. Resultado: el plan se queda para siempre en la lista de activos, con un "restante" de unos pesos o centavos, y sigue apareciendo en `InstallmentPlanPicker` al registrar movimientos.

## Idea a alto nivel

- Una acción "Marcar como pagado" / "Finalizar" en el plan (en `MsiPlanModal`, y posiblemente en la tarjeta `MsiPlanCard`), con confirmación inline como el resto de la app (sin `confirm()` del navegador).
- Un plan finalizado manualmente se trata en todos lados como liquidado: va al grupo de pagados, deja de ofrecerse en el picker de planes activos y su barra se pinta como completa/`income`.
- Debe poder **revertirse** ("Reabrir plan"), por si se finalizó por error o aparece un cargo posterior.
- El estado de finalización **no debe tocar los montos**: no se crea ningún movimiento ni se altera `paid`; el `remaining` real sigue siendo derivable. Solo cambia cómo se clasifica el plan.

## Enfoque técnico (a validar al implementar)

- Campo opcional en `InstallmentPlan` ([src/shared/domain/types.ts](../src/shared/domain/types.ts)), p. ej. `completedAt?: number | null` (epoch en ms; su ausencia = plan no finalizado manualmente). Un timestamp en vez de un booleano permite saber cuándo se cerró sin costo extra.
- `computePlanProgress` fija `isPaidOff = true` si `plan.completedAt` está presente **o** si la suma alcanza el total. Con eso `grouping.ts`, `MsiPlanCard`, `MsiPlanModal` e `InstallmentPlanPicker` heredan el comportamiento sin cambios, porque ya leen `isPaidOff`.
- Nuevos casos de uso en la feature `installments` (`Reader`/`ReaderIO` según necesiten reloj), expuestos por su slice de zustand; ningún componente corre una mónada.
- Revisar cómo se pinta el progreso cuando está finalizado manualmente con `paid < totalAmount`: `pct` sigue siendo real (p. ej. 99.8 %), pero la UI debe mostrar el plan como completo, no "Restante $3.20" en un plan verde.

## Compatibilidad con datos guardados

- `completedAt` (o como se llame) debe ser **opcional y tolerar ausencia**: los planes existentes no lo tienen y se leen como "no finalizado". No cambiar el significado de ningún campo existente.
- `normalizeExportPayload` / `replaceDataState` deben aceptar respaldos viejos sin el campo, y `decodeStateDocument` del respaldo por correo ([scripts/email-backup/lib.mjs](../scripts/email-backup/lib.mjs)) no debe romperse con él.
- Si el usuario edita el plan (cambia `totalAmount`/`installmentsCount`) estando finalizado, decidir si la finalización se conserva o se limpia.

## Dudas abiertas (resueltas)

Se implementó lo propuesto en cada una, y editar un plan finalizado conserva la finalización. Ver [agents/plans/msi-finalizar-manualmente.md](../agents/plans/msi-finalizar-manualmente.md).

- ¿Qué hacer con un abono posterior a un plan finalizado manualmente? Propuesta: nada especial, se sigue sumando a `paid`; el plan permanece finalizado hasta que se reabra.
- ¿Mostrar la diferencia perdonada ("Se finalizó con $3.20 pendientes") en el detalle del plan? Sería informativo y evita que el cierre manual esconda un error real.
- ¿Ofrecer la acción solo cuando el plan está "casi pagado" (p. ej. ≥ 95 %), o siempre? Siempre es más simple y cubre más casos; una confirmación basta como salvaguarda.

## Pasos de implementación (cuando se tome)

Siguiendo la skill `implementar-tarea`: plan en `agents/plans/msi-finalizar-manualmente.md`, tests nuevos junto a la feature (dominio de `computePlanProgress` con y sin finalización, casos de uso, y `MsiPlanModal` vía `renderFeature`), y al terminar actualizar `status` aquí y la tabla de [tasks/README.md](README.md). Actualizar también la descripción de "Installment plans / MSI" en `CLAUDE.md`.
