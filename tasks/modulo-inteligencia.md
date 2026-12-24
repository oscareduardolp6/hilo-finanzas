---
status: pendiente
priority: 10
---

# Módulo de inteligencia: análisis con IA de los últimos 6 meses

Un módulo nuevo que lea los movimientos de los **últimos 6 meses** y me cuente, con ayuda de IA, lo interesante de mis finanzas: en qué he gastado más, qué cosas he comprado y qué debería revisar.

**Relacionada:** [mcp-analisis-gastos.md](mcp-analisis-gastos.md) busca hallazgos parecidos conversando con Claude, fuera de la app. Sus cálculos ya están en `src/features/insights/domain/spending-summary.ts` y sirven para este módulo.

## Problema que resuelve

Hilo ya tiene los datos (categorías, comercios, desgloses de tickets, MSI, beneficios), pero para sacar conclusiones hay que ir mes por mes en Inicio, filtrar el historial y hacer las comparaciones de cabeza. Nadie lo hace con regularidad, así que los patrones (una categoría que va subiendo, un cargo recurrente olvidado, un producto que cada vez cuesta más) pasan desapercibidos.

## Cómo se vería

Una vista de "Análisis" con un botón para generar el reporte, que muestre al menos:

- **Dónde he gastado más:** categorías y comercios principales de los 6 meses, con su tendencia mes a mes.
- **En qué cosas he gastado:** a partir de los desgloses y los campos de producto (`description`, `brand`, `size`, `quantity`): productos más comprados y los que más dinero se llevan.
- **Qué debería revisar:**
  - categorías o comercios que subieron respecto a su promedio;
  - cargos que parecen recurrentes (suscripciones), incluidos los que cambiaron de monto;
  - gastos atípicos o posibles duplicados;
  - productos cuyo precio unitario subió, o que salen más baratos en otro comercio;
  - cuánto está comprometido en MSI y cuándo se libera;
  - dinero "Sin especificar" o gastos mal categorizados que le quitan precisión al análisis.
- **Otros datos curiosos:** ingresos contra gastos por mes, ahorro por descuentos y beneficios, parte de los tickets que pagó otra persona.

Cada hallazgo debería poder rastrearse a sus movimientos (p. ej. tocarlo abre el historial ya filtrado).

## Enfoque técnico (a validar al implementar)

- **Los números los calcula Hilo; la IA los interpreta.** Un `domain/` con funciones puras produce un resumen de los 6 meses (totales, tendencias, candidatos a revisar), y ese resumen es lo que se manda al modelo para que priorice y redacte. Así las cifras son exactas y probables en test, el envío es pequeño y barato, y el modelo no tiene que sumar.
- Las métricas locales deberían verse **aun sin clave de API o sin conexión**; la IA es la capa que se agrega encima.
- Reutilizar lo que ya hace el escaneo de tickets ([src/features/receipt-ocr/infrastructure/anthropic.ts](../src/features/receipt-ocr/infrastructure/anthropic.ts)): llamada directa del navegador a la API de Anthropic con la clave que se pega en Ajustes, y salida estructurada (`output_config.format`). El cliente entra como puerto en `Deps`, con su doble en memoria para test.
- Feature nueva (p. ej. `src/features/insights/`) con sus capas de siempre: dominio, caso de uso (`ReaderTaskEither`), slice y UI para los dos árboles (móvil y escritorio).
- Reusar los cálculos existentes en vez de duplicarlos: `computeCategoryPortions` (desgloses), `computePlanProgress` (MSI), `computeBenefitTotals` (beneficios).

## Reglas del dominio que el análisis debe respetar

- Gasto = `expense` **más** `transfer` con `taggedAsExpense`. Las demás transferencias no son gasto ni ingreso.
- Un ticket con pago dividido son varios movimientos con el mismo `split.groupId`: para contar compras o detectar duplicados es **un** ticket, y un producto repartido entre dos pagos es un solo producto.
- Lo que pagó otra persona (`paidBy`) cuenta como gasto, aunque no toque saldos.
- Los descuentos de un desglose son ahorro, no ingreso. Los ingresos antiguos en la categoría `Descuentos` (escáner original) tampoco deberían inflar el ingreso del análisis.
- Los abonos de un plan MSI son gasto en el mes en que se pagan; no sumar además el `totalAmount` del plan.
- Datos viejos sin desglose ni campos de producto son lo normal: cada sección debe tolerar que falten y decirlo en vez de mostrar conclusiones vacías o engañosas.

## Privacidad y costo

- Sería la segunda excepción a "los datos no salen a terceros" (hoy solo salen las fotos de los tickets, ver "Product direction" en [CLAUDE.md](../CLAUDE.md)). Debe ser **opt-in**: nada se envía sin que el usuario lo pida, y la pantalla debe decir qué se manda.
- Mandar solo lo necesario: agregados y unos cuantos movimientos de ejemplo, sin correo, nombres de cuentas ni nombres de personas (`paidBy`).
- Cada análisis cuesta dinero de la clave del usuario: generarlo a mano, no en automático, y guardar el último resultado para releerlo sin volver a pagar.

## Fuera de alcance (por ahora)

- Chat libre para preguntarle cosas a los datos.
- Recomendaciones de inversión o de productos financieros.
- Reportes programados o notificaciones (p. ej. un resumen mensual por correo).
- Presupuestos y alertas (ver [budget-mode.md](budget-mode.md)).

## Dudas abiertas

- ¿La ventana son los últimos 6 meses completos, con el mes en curso aparte, o 6 meses incluyendo el actual? Propuesta: la primera, para no comparar un mes a medias contra meses completos. ¿Y qué se muestra si hay menos de 6 meses de historial?
- ¿Pestaña nueva (la navegación móvil ya está llena) u hoja que se abre desde Inicio o Ajustes?
- ¿Misma clave y modelo que el escaneo de tickets, o un modelo propio? El default del escaneo está elegido por costo y quizá no alcance para un buen análisis. Si se comparte, conviene renombrar el ajuste en la UI sin romper lo ya guardado (`OCR_SETTINGS_STORAGE_KEY`).
- ¿El último análisis se guarda solo en el dispositivo (como los ajustes de OCR) o viaja en Firestore? Si viaja, es una colección opcional que debe tolerar ausencia en datos y respaldos viejos.
- Los comercios y productos se escriben a mano y varían (mayúsculas, acentos, abreviaturas del ticket): ¿se normalizan localmente o se le pide al modelo que los agrupe? Lo segundo choca con que las cifras las calcule Hilo.
