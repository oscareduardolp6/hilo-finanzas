# Plan: al escanear un ticket, usar la fecha de hoy (no la del ticket)

Implementa [tasks/fecha-de-hoy-en-ticket.md](../../tasks/fecha-de-hoy-en-ticket.md). **Estado: pendiente** (plan escrito, sin implementar).

> Este plan es una foto del enfoque al momento de escribirlo. Si la implementación se desvía, o un cambio posterior toca el código que describe, **actualiza este archivo en el mismo cambio** (ver "Keeping specs and plans in sync with the code" en CLAUDE.md).

## Context

El escaneo abre "Nuevo movimiento" con la fecha impresa en el ticket. El recorrido hoy es:

1. [scan-receipt.ts](../../src/features/receipt-ocr/application/scan-receipt.ts) llama a `buildReceiptDraft` con `today: isoFromEpoch(deps.clock())`.
2. `buildReceiptDraft` ([draft.ts](../../src/features/receipt-ocr/domain/draft.ts)) se queda con la fecha del ticket si es `YYYY-MM-DD`; si no, con `today`.
3. `receiptToFormDraft` ([to-form.ts](../../src/features/receipt-ocr/domain/to-form.ts)) copia `date: draft.date || base.date`.

Queremos que el formulario abra siempre con la fecha local de hoy. La consecuencia buscada: un ticket del mes pasado escaneado hoy cuenta en el mes actual, salvo que el usuario cambie la fecha antes de guardar.

## Diseño

### El cambio: `receiptToFormDraft` recibe "hoy"

En [to-form.ts](../../src/features/receipt-ocr/domain/to-form.ts):

- `ToFormOptions` gana `today: string`, **obligatorio**, para que el typecheck marque a cualquier llamador que lo omita.
- `date: draft.date || base.date` pasa a `date: today`.

No sirve usar `base.date`: sale de `initialFormState`, que llama a `todayIso()` (reloj real), y el test no sería determinista.

En [scan-receipt.ts](../../src/features/receipt-ocr/application/scan-receipt.ts):

- Calcular `const today = isoFromEpoch(deps.clock())` una sola vez, **después** de `receiptGateway.scan` (como hoy), y pasarlo a `buildReceiptDraft` y a `receiptToFormDraft`. Así "hoy" es el día en que se abre el formulario, aunque la lectura cruce la medianoche.
- Ajustar el comentario sobre `isoFromEpoch`, que habla de "la fecha del ticket".

### Lo que no cambia

- `buildReceiptDraft` sigue conservando la fecha del ticket; `ReceiptDraft.date` queda sin lector en la app.
- El prompt y el esquema de [anthropic.ts](../../src/features/receipt-ocr/infrastructure/anthropic.ts) siguen pidiendo `date`.
- La fecha sigue editable en el formulario; `switchFormType` gasto ↔ transferencia ya la conserva.
- Total, tienda, categoría, desglose y descuentos: igual.
- Movimientos guardados: no se tocan. No hay migración ni cambio de forma de datos.

### Duda abierta de la tarea: ¿se sigue pidiendo la fecha al modelo?

**Decidido con el usuario: sí, se deja.** Quitarla toca el prompt, el esquema, `ReceiptScan`, `ReceiptDraft`, `buildReceiptDraft` y su test de regresión ([test/unit/receipt.test.js](../../test/unit/receipt.test.js)), y solo ahorra un campo corto de la respuesta. Si más adelante molesta el dato muerto, es una limpieza aparte.

## Pasos

1. **Tests primero** (deben fallar antes del cambio):
   - [to-form.test.ts](../../src/features/receipt-ocr/domain/to-form.test.ts): agregar `today: '2026-09-15'` a `opts`; la primera prueba espera `date: '2026-09-15'` aunque el borrador traiga `'2026-09-01'`. Agregar un caso con nombre propio ("la fecha es la de hoy, no la del ticket") para que la regla se lea sola.
   - [receipt-ocr.test.tsx](../../src/features/receipt-ocr/ui/receipt-ocr.test.tsx): en "del ticket al formulario", esperar `date: isoFromEpoch(AHORA)` en vez de `'2026-09-01'`. `AHORA` se importa de [render-feature.tsx](../../src/test/render-feature.tsx); derivarlo con `isoFromEpoch` lo hace independiente de la zona horaria.
2. Cambiar `to-form.ts` y `scan-receipt.ts`.
3. `npm test` y `npm run typecheck`.
4. Documentación (ver abajo).

## Archivos tocados

Código:

- `src/features/receipt-ocr/domain/to-form.ts` y `to-form.test.ts`
- `src/features/receipt-ocr/application/scan-receipt.ts`
- `src/features/receipt-ocr/ui/receipt-ocr.test.tsx`

La suite de regresión (`test/`) no se edita. [test/integration/receipt.test.jsx](../../test/integration/receipt.test.jsx) escanea un ticket fechado `2026-03-01`, pero no asserta la fecha y revisa el historial con "Ver todo el tiempo".

Documentación:

- [tasks/fecha-de-hoy-en-ticket.md](../../tasks/fecha-de-hoy-en-ticket.md): `status: implementada`.
- [tasks/README.md](../../tasks/README.md): estado en la tabla.
- [tasks/ocr-ticket-desglosado.md](../../tasks/ocr-ticket-desglosado.md): "fecha" pasa a "fecha de hoy" en las decisiones y se quita el párrafo "Cambio pendiente".
- [agents/plans/ocr-ticket-desglosado.md](ocr-ticket-desglosado.md): en la sección 4, `date` es la de hoy.
- [tasks/receipt-ocr.md](../../tasks/receipt-ocr.md): reescribir la nota "Cambio pendiente sobre la fecha" como comportamiento vigente.
- [CLAUDE.md](../../CLAUDE.md): en el párrafo del escaneo, decir que el formulario abre fechado hoy.
- Este plan: estado y desviaciones, si las hay.

## Verificación

- `npm test` y `npm run typecheck`.
- En `npm run dev`, con la respuesta del modelo simulada (`fetch` sustituido en la página, sin llamar a Anthropic) y una fecha vieja en el ticket: el formulario abre con la fecha de hoy, se puede cambiar, y el movimiento se guarda con la que quede en el campo.
