---
status: implementada
priority: 2
---

# Al escanear un ticket, usar la fecha de hoy (no la del ticket)

Cambia una decisión de [ocr-ticket-desglosado.md](ocr-ticket-desglosado.md), la tarea que detalla cómo un ticket escaneado se registra como movimiento.

Plan de implementación: [agents/plans/fecha-de-hoy-en-ticket.md](../agents/plans/fecha-de-hoy-en-ticket.md).

## Problema que resuelve

Hoy el formulario que abre el escaneo se llena con la **fecha impresa en el ticket** (la de hoy solo si el modelo no la vio o la devolvió en un formato inválido). Queremos que un registro creado desde un ticket tome la **fecha de hoy**.

## Comportamiento esperado

- Al escanear un ticket, el formulario "Nuevo movimiento" se abre con la fecha de hoy (la local del usuario), sin importar la fecha que traiga el ticket.
- La fecha sigue siendo editable en el formulario antes de guardar.
- Todo lo demás que llena el escaneo (total pagado, tienda, categoría dominante, desglose y descuentos) no cambia.
- Los movimientos ya guardados no se tocan.

## Notas para implementar

- El punto de cambio es `receiptToFormDraft` ([src/features/receipt-ocr/domain/to-form.ts](../src/features/receipt-ocr/domain/to-form.ts)): hoy hace `date: draft.date || base.date`.
- `buildReceiptDraft` ([src/features/receipt-ocr/domain/draft.ts](../src/features/receipt-ocr/domain/draft.ts)) conserva la fecha del ticket y la suite de regresión lo comprueba ([test/unit/receipt.test.js](../test/unit/receipt.test.js)). Si el cambio se hace en `receiptToFormDraft`, esa suite no se edita.
- "Hoy" debería salir del reloj inyectado (`deps.clock`, como ya hace [scan-receipt.ts](../src/features/receipt-ocr/application/scan-receipt.ts)) para que los tests sean deterministas.
- Actualizar los tests que hoy esperan la fecha del ticket en el formulario: [to-form.test.ts](../src/features/receipt-ocr/domain/to-form.test.ts) y [receipt-ocr.test.tsx](../src/features/receipt-ocr/ui/receipt-ocr.test.tsx).

## Al terminar

Además de lo habitual (status aquí y en [README.md](README.md), y el plan en `agents/plans/`):

- Actualizar [ocr-ticket-desglosado.md](ocr-ticket-desglosado.md) y [su plan](../agents/plans/ocr-ticket-desglosado.md) para que describan la fecha de hoy como el comportamiento vigente.

## Dudas resueltas

- ¿Se sigue pidiendo la fecha al modelo aunque el formulario ya no la use? **Sí, se deja.** Es el cambio más chico; quitarla simplificaría el prompt y el esquema, pero obligaría a cambiar `buildReceiptDraft` y su test de regresión.
