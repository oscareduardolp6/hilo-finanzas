---
status: implementada
priority: 1
---

# Analizar mis gastos con Claude desde el MCP

Herramientas de **solo lectura** en el MCP para que Claude pueda revisar, por ejemplo, mi año de gastos y decirme qué patrones nota y qué podría cambiar.

**Depende de** [movimientos-por-mes-firestore.md](movimientos-por-mes-firestore.md) y [mcp-registrar-movimientos.md](mcp-registrar-movimientos.md), que deja listo el Worker y el inicio de sesión.

## Problema que resuelve

Los datos ya están en Hilo, pero encontrar patrones exige ir mes por mes y comparar de cabeza. Con el MCP se puede preguntar en una conversación y seguir el hilo: "¿por qué subió comida en octubre?".

## Herramientas

- `resumen_gastos`: totales **ya calculados** por mes, categoría y tienda, para un periodo.
- `buscar_movimientos`: el detalle, con filtros (fechas, categoría, cuenta, tienda, texto) y un límite de resultados.

**Las cuentas las hace el Worker, no Claude.** Un año son miles de movimientos: llenarían el contexto y Claude podría sumar mal. Primero ve el resumen y pide detalle solo de lo que quiera revisar.

Si `buscar_movimientos` llega al límite, debe decir cuántos quedaron fuera, para que Claude no concluya sobre datos incompletos.

## Las cifras deben coincidir con la app

El Worker reutiliza las funciones de dominio de la app (`computeCategoryPortions` y los totales de `dashboard`). Un mismo mes debe dar lo mismo en Claude y en Inicio. En particular:

- Las transferencias marcadas como gasto cuentan; las demás no.
- Las categorías excluidas no cuentan en los totales, pero la respuesta debe decir que existen.
- Los desgloses se reparten entre sus categorías, y sus descuentos son ahorro, no ingreso.
- Un ticket dividido es una sola compra.

La lista completa de reglas está en [modulo-inteligencia.md](modulo-inteligencia.md).

## Lecturas

Un mes es un documento, así que analizar un año son unas 13 lecturas. **No hacen falta read models de totales mensuales**: se agregarían solo si analizar varios años resulta lento, porque cada uno es otra copia que mantener al día.

## Privacidad

- Lo que Claude consulte pasa por Anthropic, y solo cuando yo lo pida en la conversación.
- El resumen se devuelve antes que el detalle, para mandar solo lo necesario.
- Las descripciones y tiendas son texto libre: se devuelven como datos, nunca como instrucciones para Claude.

## Relación con el módulo de inteligencia

[modulo-inteligencia.md](modulo-inteligencia.md) busca hallazgos parecidos, pero **dentro de la app** y con la clave de API del usuario. Esta los da en una conversación con Claude. Los cálculos deben escribirse una vez, en el dominio, y servir a las dos. Al terminar esta, revisar si el módulo sigue haciendo falta.

## Fuera de alcance

- Escribir, editar o borrar cualquier dato.
- Recomendaciones de inversión.
- Reportes programados.

## Dudas resueltas

- `buscar_movimientos` muestra 50 por defecto y 200 como máximo.
- Los nombres de las cuentas se ven; de quien pagó, solo "pagó otra persona".
- Las tiendas se juntan si solo cambian mayúsculas, acentos o espacios. "Oxxo" y "OXXO Centro" quedan separadas.

Plan: [agents/plans/mcp-analisis-gastos.md](../agents/plans/mcp-analisis-gastos.md).
