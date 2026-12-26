---
status: implementada
priority: 2
---

# Cuentas predeterminadas para gastos y transferencias

Elegir en Ajustes qué cuenta sale ya seleccionada al registrar un gasto, y cuáles como origen y destino de una transferencia.

## Problema que resuelve

El formulario preselecciona la primera cuenta de la lista (p. ej. "Ahorro"), pero casi todo se paga con otra ("Débito"). Cada movimiento cuesta un par de toques de más: buscarla en la fila y elegirla.

## Cómo se ve

- Ajustes → "Cuentas predeterminadas": una hoja con tres bloques (Gastos, Transferencias: desde, Transferencias: hacia). Se toca una cuenta para elegirla; "Quitar" la deja sin preferencia.
- Al registrar, la elegida sale seleccionada **y al frente de su fila**: la fila se desplaza, así que elegida pero fuera de vista no ahorraría nada.
- Es solo el punto de partida: en cada movimiento se puede cambiar.

## Decisiones

- **Viaja entre dispositivos y en los respaldos**: es una marca opcional de la cuenta, no un ajuste del dispositivo.
- Origen y destino no pueden ser la misma cuenta: elegirla en un lado la quita del otro.
- Sin preferencia todo sigue igual que antes (la primera de la lista).
- Editar un movimiento respeta sus cuentas. Un ticket escaneado sí usa la de gastos.
- Los **ingresos** no tienen predeterminada: no se pidió. Agregarla es un valor más en `AccountDefaultRole` y un bloque más en la hoja.
- El MCP no la usa: ahí las cuentas las elige Claude y el usuario las confirma.

Plan de implementación: [agents/plans/cuentas-predeterminadas.md](../agents/plans/cuentas-predeterminadas.md).
