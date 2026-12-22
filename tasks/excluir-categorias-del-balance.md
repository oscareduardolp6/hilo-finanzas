---
status: implementada
priority: 2
---

# Excluir categorías del balance general

Poder marcar categorías para que **no cuenten** en los totales de Inicio (Gastos, Ingresos y "Gastos por categoría").

## Problema que resuelve

Casi todo se paga con la TDC, y en el momento se hace una transferencia por el mismo importe a una cuenta que da rendimiento, **marcada como gasto**: ahí se registra el gasto, con su categoría real. A fin de mes se paga la TDC, y para la app ese pago es *otro* gasto: es dinero que ya no está.

Resultado: con $10,000 comprados con la TDC, Inicio muestra $20,000 de gastos cuando fueron $10,000.

## Idea a alto nivel

- El usuario crea a mano una categoría para el pago de la TDC (p. ej. "Pago TDC") y la marca como **excluida**. La app no la crea ni la reconoce por nombre.
- Como las categorías no tienen pantalla propia (se crean al vuelo desde el formulario), la marca se pone en una hoja nueva que se abre desde Ajustes, con un interruptor por categoría. Sirve para cualquier categoría, de gasto o de ingreso.
- Lo que caiga en una categoría excluida no suma en Gastos ni en Ingresos y no sale en la dona.

## Lo que no cambia

- **Los saldos.** El pago de la TDC sí es dinero que salió: el "Saldo total", el saldo de cada cuenta y la pestaña Evolución siguen contándolo.
- **Los movimientos.** Se siguen viendo en Inicio ("Movimientos recientes") y en el Historial, con sus filtros y su búsqueda.
- **Los datos guardados.** La marca es un campo opcional de la categoría; sin él, todo se comporta como hoy.

## Decisiones

Supuestos al escribir la tarea; cambiarlos aquí y en el plan si no son los que se quieren:

- "Balance general" = los totales de gasto e ingreso de Inicio, que son los únicos que la app suma por periodo. No el saldo.
- La marca vale para todos los meses, también los ya pasados (se calcula al vuelo, no se guarda en cada movimiento).
- No se muestra en Inicio cuánto quedó excluido.

## Relación con otras tareas

[budget-mode.md](budget-mode.md) y [modulo-inteligencia.md](modulo-inteligencia.md), cuando se tomen, deberían respetar la marca para no contar doble el pago de la TDC.

Plan de implementación: [agents/plans/excluir-categorias-del-balance.md](../agents/plans/excluir-categorias-del-balance.md).
