---
status: implementada
priority: 1
---

# Guardar los movimientos por mes en Firestore

Dejar de guardar todo en un solo documento (`users/{uid}`, un blob comprimido) y pasar a **un documento por mes**, más un read model con los saldos y el avance de MSI. Así cada cambio escribe solo su registro.

Es la base de [mcp-registrar-movimientos.md](mcp-registrar-movimientos.md) y [mcp-analisis-gastos.md](mcp-analisis-gastos.md), pero vale por sí sola.

## Problema que resuelve

- **Un cambio puede pisar datos de otro lado.** La app lee el documento al abrir y lo reescribe completo con cada cambio (`firestoreStateRepository.save`), sin enterarse de lo que se escribió por fuera. Con el celular y la PC abiertos, o con un MCP registrando, el último que guarda borra lo de los demás.
- **Un documento de Firestore no puede pasar de 1 MiB.** Comprimir dio margen, pero el historial solo crece.
- **Nadie puede consultar una parte.** Para ver un mes o un saldo hay que bajar y descomprimir todo.

## Diseño

```
users/{uid}                       ← el blob actual: se conserva como respaldo, sin más escrituras
users/{uid}/months/2026-12        ← los datos reales
  transactions: { tx_abc: { ... } }
users/{uid}/<colecciones chicas>  ← cuentas, categorías, planes, beneficios y tombstones
users/{uid}/readModels/balances   ← derivado, se puede reconstruir
  accounts: { nu: -1834050 }      ← suma de los movimientos, en centavos
  plans:    { plan_tv: 450000 }   ← lo abonado a cada plan MSI, en centavos
```

- **Los meses son la fuente de la verdad.** El mes no es un read model: es donde vive el movimiento. El único read model es `balances`.
- **Las colecciones chicas** van una por documento, con sus registros en un mapa por `id`, igual que los movimientos.
- **Cada escritura toca solo su registro**: `set` con `mergeFields: [new FieldPath('transactions', id)]`, que reemplaza ese movimiento y crea el mes si no existe. Borrar usa `deleteField()`. Un `merge: true` normal no sirve para editar: dejaría vivos los campos que el movimiento nuevo ya no trae.
- **Mes y saldos se escriben en un mismo `writeBatch`**: se guardan los dos o ninguno.
- **Los saldos se mueven con `increment()`**, para que dos dispositivos registrando a la vez cuenten los dos, y en **centavos enteros**, para no acumular errores de redondeo.
- **Saldo mostrado = `initialBalance` + `accounts[id]`.** Así editar el saldo inicial no toca el read model.

### Por qué por mes y no un documento por movimiento

Firestore cobra por documento leído o escrito, no por tamaño, y la app necesita todo el historial en memoria (saldos, búsqueda, Evolución). El historial real ya pasa de 16 mil movimientos:

| | Por movimiento | Por mes |
| --- | --- | --- |
| Abrir la app | más de 16 mil lecturas | ~12 por año de historial |
| Migrar o restaurar un respaldo | más de 16 mil escrituras | ~12 por año de historial |
| Copia local para ahorrar lecturas | Indispensable | Opcional |

El plan gratuito ronda 50 mil lecturas y 20 mil escrituras al día (confirmar las cifras vigentes al implementar).

### El efecto de un movimiento

Una función pura, `efecto(movimiento)`, devuelve cuánto mueve cada cuenta y cada plan. Debe coincidir siempre con `computeAccountBalance` y `computePlanProgress`:

| Acción | Mes | Saldos |
| --- | --- | --- |
| Crear | Agrega el movimiento | `efecto(nuevo)` |
| Editar | Reemplaza el movimiento | `efecto(nuevo) − efecto(anterior)` |
| Borrar | Quita el movimiento | `−efecto(anterior)` |
| Cambiar la fecha a otro mes | Quita de uno y agrega en el otro | Igual que editar |

Lo pagado por otra persona (`paidBy`) no mueve ningún saldo. Un ticket dividido guarda, edita y borra todas sus piernas en el mismo batch.

## Requisito: editar o borrar con datos viejos

**Es el punto más delicado del diseño.** Si la PC tiene en memoria un gasto de $250 que el celular ya cambió a $300, editarlo o borrarlo desde la PC calcula la diferencia contra $250 y deja el read model mal. Lo mismo pasa si el otro dispositivo ya lo borró o lo cambió de mes.

- **La app calcula los saldos desde los movimientos.** Solo usa el read model unos instantes al abrir, mientras termina de cargar el historial (decidido en el plan).
- **Al abrir, recalcula y compara.** Si `balances` no coincide con los meses, lo corrige. La corrección se hace en una transacción que relee los meses, para no pisar un cambio que entró mientras tanto.
- **Los movimientos son correctos aunque el read model se desfase**: siempre se puede reconstruir, nunca al revés.
- **Un registro borrado en un dispositivo no debe revivir** porque otro lo editó con datos viejos.
- **La app debe refrescar sus datos** al volver a primer plano, para que lo viejo dure poco.

Decidir en el plan si editar y borrar usan `runTransaction` (lee el valor vigente y evita el desfase de origen, pero necesita conexión) o el batch con corrección al abrir.

## Migración

Ya se perdieron datos reales una vez por confundir "no pude leer" con "está vacío" (ver el comentario de `migrate-to-firestore.ts`). Por eso:

- **Una lectura fallida nunca cuenta como vacío**: si no se pudo leer, no se escribe nada.
- **Se puede repetir**: correrla dos veces, o que se corte a la mitad, no duplica ni pierde nada.
- **Se comprueba antes de darla por buena**: mismos registros por colección, mismos saldos y mismo avance de MSI que el blob. Solo entonces se escribe la marca de "migrado".
- **El blob viejo se conserva intacto.**
- **Una app vieja no puede seguir escribiendo el blob.** Una pestaña o PWA con la versión anterior lo haría sin saber de la migración, y esos cambios se perderían. Las reglas deben rechazar escrituras a `users/{uid}` cuando ya existe la marca; la app vieja muestra entonces su aviso de error al guardar.
- **Tener un respaldo reciente en la mano** antes de correrla con los datos reales, y ensayarla antes con una copia.
- Los movimientos con fecha ausente o inválida necesitan un lugar propio: no se descartan.

## Qué hay que tocar

- `StateRepository` y `persistence.ts`: hoy guardan el estado completo; ahora hay que saber qué registros cambiaron.
- `hydrate` y `migrateToFirestore`, conservando `loadFailed` y la regla de no guardar la demo.
- [firestore.rules](../firestore.rules): la regla actual cubre solo `users/{uid}`, **no sus subcolecciones**.
- Los índices: excluir el mapa `transactions`, porque Firestore indexa cada campo del mapa y hay un máximo de entradas por documento.
- Restaurar un respaldo: reemplazo total, incluidos los meses que el respaldo no trae, y read model recalculado.
- [scripts/email-backup/](../scripts/email-backup/): **si no se actualiza a la vez, seguirá mandando el blob congelado** como si fuera un respaldo al día.
- `CLAUDE.md`: secciones de backend, State flow y compatibilidad.

El modo local (IndexedDB), el dominio y la UI no deberían cambiar. El formato del respaldo tampoco.

## Pruebas que no pueden faltar

- Dos dispositivos registran a la vez: quedan los dos movimientos y el saldo correcto.
- **Dos dispositivos editan el mismo movimiento**, y uno edita mientras el otro borra: al volver a abrir, el read model coincide con los meses.
- `efecto()` contra `computeAccountBalance` y `computePlanProgress`, con todos los tipos: transferencias, MSI, pago dividido, `paidBy` y datos viejos.
- Editar quitando un campo (p. ej. el desglose) lo borra de verdad.
- Cambiar un movimiento de mes no lo duplica ni lo pierde.
- Migración repetida, interrumpida y con lectura fallida.
- Las reglas, con el emulador de Firestore.

## Fuera de alcance

- Servidor, API o base de datos propios. Se evaluó y no se justifica por las lecturas; se reconsideraría para compartir cuentas, tener muchos usuarios o unificar varios proyectos.
- Read models de totales mensuales: el documento del mes ya agrupa lo necesario.

## Dudas resueltas

Detalle en [el plan](../agents/plans/movimientos-por-mes-firestore.md).

- **Peso del mes más cargado:** ~91 KB (octubre de 2026), lejos de 1 MiB.
- **Refrescar o escuchar en vivo:** se refresca al volver a primer plano, sin `onSnapshot`.
- **Copia local:** desde el inicio. Sin ella, abrir la app sería más lento que antes.
- **Editar y borrar** usan `runTransaction`; sin conexión, el cambio espera en una cola del dispositivo.
