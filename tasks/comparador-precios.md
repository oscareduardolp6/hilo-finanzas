---
status: pendiente
priority: 15
---

# Modo comprador: dónde me conviene comprar

Buscar un artículo y ver en dónde lo he comprado y a qué precio, ordenado del más barato al más caro.

## Problema que resuelve

Los precios ya están en los movimientos, pero no hay forma de compararlos: el buscador de Historial muestra movimientos, no artículos ordenados por precio, así que no se sabe de un vistazo en dónde conviene comprar algo.

## Idea a alto nivel

- Un modo "comprador" con un buscador de artículos (sin distinguir acentos ni mayúsculas).
- Resultados ordenados **del más barato al más caro**, cada uno con comercio, precio, fecha y, cuando existan, marca, tamaño y cantidad.
- Debe buscar también en los **subregistros de los tickets** (los renglones del desglose), no solo en el concepto del movimiento. Un renglón toma el comercio y la fecha de su movimiento.
- También cuentan los gastos sin desglose que describan el artículo, y las transferencias marcadas como gasto.
- Desde un resultado se puede abrir el movimiento o ticket de origen.

Es la vista "seguimiento de precios por producto" que quedó fuera de [cuentas-completas-tickets.md](cuentas-completas-tickets.md).

## Cosas a cuidar

- Comparar **precio unitario**, no el total del renglón (2 piezas por $48 es lo mismo que 1 por $24).
- En un ticket con pago dividido, un mismo renglón aparece repartido en varios movimientos: hay que juntarlo y mostrarlo una sola vez.
- `size`, `brand` y `quantity` son opcionales y muchos registros no los tienen.

## Dudas abiertas

- ¿Cómo se reconoce "el mismo artículo" si los tickets lo escriben distinto? Empezar por texto y ver qué tan ruidoso sale.
- ¿Cómo se comparan tamaños distintos (1 L contra 600 ml)? ¿Precio por litro o kilo?
- ¿Un resultado por compra, o uno por comercio con el último precio? Un precio viejo puede salir como el más barato y ya no existir.
- Los descuentos van en renglones aparte: ¿se compara precio de lista o precio con descuento?
- ¿Es pestaña propia o parte del buscador de Historial?
