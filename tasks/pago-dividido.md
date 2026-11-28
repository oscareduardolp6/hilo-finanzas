---
status: implementada
priority: 2
---

# Pago dividido de un ticket (vales + TDC + otra persona)

Plan de implementación: [agents/plans/pago-dividido.md](../agents/plans/pago-dividido.md).

## Problema que resuelve

En el súper, un mismo ticket casi nunca se paga con una sola cosa: una parte va con **vales de despensa**, otra con la **tarjeta de crédito**, y a veces **la novia paga una parte**. Hoy un movimiento resta su monto completo de UNA cuenta, así que hay que elegir entre:

- registrar el ticket completo (y saber "cuánto gastamos en súper") pero con la cuenta equivocada, o
- registrar varios movimientos sueltos y perder el ticket como unidad.

Además, cuando el ticket está desglosado, encontrar qué productos suman exactamente lo que se pagó con vales es tedioso, y muchas veces **no hay combinación exacta**.

## Cómo se vería

- En el formulario de gasto (o de transferencia marcada como gasto), un toggle **"Dividir el pago"**: se agregan pagos extra (una cuenta, como la de vales, u **"Otra persona"** con su nombre) con su monto. El pago principal — el del formulario de siempre — se queda con el resto.
- Con desglose, un botón **"Repartir productos"** asigna automáticamente a cada pago la combinación de productos que suma su monto. Si no hay combinación exacta, **un producto se parte** entre dos pagos para cuadrar al centavo.
- También se puede asignar a mano un producto a un pago ("esto lo pagó Ana") y la repartición automática respeta lo asignado.
- Los totales por categoría ven el ticket completo; cada cuenta solo pierde lo que pagó.

## Decisiones tomadas

- **La parte de otra persona cuenta como gasto** (suma a la categoría y a "Gastos del mes": "cuánto gastamos") **pero no toca ningún saldo**. Se registra como pagador "Otra persona" con nombre, no como una cuenta de Hilo.
- **Sin combinación exacta → se parte un producto** (el más chico que alcance a cubrir el faltante), en vez de dejar una diferencia sin asignar.
- La TDC se registra como **transferencia marcada como gasto**, así que el pago dividido funciona también ahí: la transferencia es el pago principal y los vales / la otra persona son pagos extra.
- **Modelo:** un ticket dividido se guarda como varios movimientos normales ligados por un `split.groupId` (no como un solo movimiento con una lista de pagos), para que saldos, evolución, filtros del historial y versiones viejas de la app sigan funcionando sin cambios. Detalle en el plan.

## Fuera de alcance (por ahora)

- Agrupar las piernas de un ticket en una sola fila del historial / Inicio (de entrada cada pago es su fila, con una insignia "Pago dividido").
- Que el escaneo de tickets (OCR) detecte solo el pago con vales.
- Preferir productos "de despensa" al repartir en vales.
