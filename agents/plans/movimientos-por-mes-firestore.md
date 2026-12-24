# Plan: guardar los movimientos por mes en Firestore

> Implementa [tasks/movimientos-por-mes-firestore.md](../../tasks/movimientos-por-mes-firestore.md). Si el código diverge de lo aquí descrito, actualiza este documento en el mismo cambio.

## Context

Hoy todo vive en un solo documento comprimido (`users/{uid}`) que la app reescribe completo con cada cambio. Dos dispositivos se pisan, y el futuro MCP no podría escribir sin riesgo. Se pasa a un documento por mes, más un read model de saldos.

Condiciones de Oscar: **no perder ningún dato, que no se note en la app y que no se degrade el rendimiento.**

### Lo que medí (respaldo del 22 de diciembre, solo lectura)

| | |
| --- | --- |
| Movimientos / meses | 16,719 en 131 meses (2015-01 a 2026-12) |
| Mes más pesado | ~91 KB (oct 2026). Límite de Firestore: 1 MiB |
| Blob comprimido de hoy | 416 KB |
| Los mismos datos por mes, sin comprimir | ~3.4 MB |
| Datos raros (ids repetidos, fechas inválidas, cuentas huérfanas, más de 2 decimales) | 0 |

**Sobre el rendimiento.** Bajar siempre todo el historial por mes sería más lento que hoy: 131 documentos y unas 8 veces más datos, porque por mes ya no van comprimidos. Se resuelve con dos cosas:

1. **Primero el mes, el resto en segundo plano** (idea de Oscar). Inicio solo necesita el mes en curso, los saldos y el avance de MSI, y los dos últimos salen del read model.
2. **Copia local**: en las siguientes aperturas solo se bajan los meses que cambiaron.

Guardar también mejora: se manda un movimiento en vez de los 416 KB.

## Diseño

### Estructura

```
users/{uid}                                  blob actual: intacto, sin más escrituras
users/{uid}/meta/current                     { dataset: 'ds_x' }  ← la marca de "migrado"
users/{uid}/datasets/ds_x/months/2026-12     { transactions: {id: …}, order: [ids], updatedAt }
users/{uid}/datasets/ds_x/months/sin-fecha   fechas ausentes o inválidas
users/{uid}/datasets/ds_x/catalog/accounts   { records: {id: …}, order, updatedAt }
             …/catalog/{categories, installmentPlans, benefitPrograms}
             …/catalog/tombstones-2026-12    por mes de borrado, para que no crezca sin límite
             …/readModels/balances           { accounts: {id: centavos}, plans: {id: centavos}, updatedAt }
```

**Dos cambios respecto a la tarea.** Uno: la tarea decía que la app nunca muestra saldos del read model; ahora lo hace unos instantes al abrir, hasta tener el historial. Es seguro porque los saldos se escriben siempre en la misma transacción que el movimiento. Dos: el nivel `datasets/{id}`. Migrar, restaurar un respaldo o importar de Monefy reescribe miles de movimientos y puede no caber en una sola escritura atómica (límite de 10 MiB). Con este nivel se escribe un juego de datos nuevo, se relee, se comprueba y **al final se cambia el apuntador en un solo paso**. Si se corta a la mitad, siguen vigentes los datos anteriores. El juego anterior queda guardado.

`order` conserva el orden actual de cuentas, categorías y movimientos empatados; un mapa de Firestore no lo guarda.

### Guardar un cambio

- `persistence.ts` compara contra el último estado sincronizado y manda solo los registros distintos. Los guardados van en fila, uno a la vez.
- **Todo guardado normal usa `runTransaction`** (resuelve la duda de la tarea): lee el apuntador y los meses afectados, calcula el efecto contra el valor **vigente en el servidor** y escribe registro + saldos juntos. El read model no se desfasa y un reintento no cuenta doble.
- Escribe con `mergeFields` por registro, `deleteField()`, `increment()` en centavos y `serverTimestamp()`. `order` va completo (la transacción ya lo leyó), sin `arrayUnion/arrayRemove`.
- **Los saldos van con `merge`, no con `mergeFields`**: con `mergeFields`, Firestore borra el campo y luego aplica el `increment` sobre nada. Lo encontró la prueba con el emulador.
- Si otro dispositivo ya borró o movió de mes el registro, **no revive**: se descarta ese cambio, se recargan los datos y se avisa con un toast.
- Si los dos editaron el mismo movimiento, gana la edición más reciente (`updatedAt`).
- Sin señal: el cambio queda en la cola de pendientes, un toast avisa que se enviará después, y **se reintenta solo** al volver la conexión o la app a primer plano.
- Cambios masivos (más de 300 registros: Monefy, "Borrar movimientos"): se aplican sobre los datos más recientes y se guardan como juego nuevo.
- Restaurar un respaldo: reemplazo total, siempre como juego nuevo.

### Con mala conexión

**Lo que pasó la otra vez** (noviembre): la app no pudo leer Firestore, lo tomó por vacío y subió encima una copia vieja del teléfono, porque cada guardado reescribía todo. Ya se corrigió que confunda "no pude leer" con "vacío". Este cambio quita además la causa de fondo: **un guardado normal solo puede tocar el registro que cambiaste**, así que aunque algo falle no tiene forma de borrar el historial.

| Situación | Hoy | Con el cambio |
| --- | --- | --- |
| Registras y no hay señal | Queda en memoria; si cierras la app, **se pierde sin aviso** | Se guarda primero en el teléfono y se envía al reconectar, aunque cierres la app |
| Abres la app sin señal | Datos de ejemplo y no guarda nada | Tus datos de la copia local, con un aviso; puedes registrar |
| Se guardó, pero la confirmación nunca llegó | Se reenvía todo | Se reenvía el registro; como su `id` ya existe, no se duplica ni mueve el saldo dos veces |
| La señal se corta al guardar | — | Movimiento y saldo entran juntos, o ninguno |

- **Cola de pendientes** en IndexedDB (`cloud:{uid}:pending`): los registros cambiados se escriben ahí **antes** de enviarse y se quitan solo cuando el servidor confirma. Al abrir, se vuelven a aplicar sobre los datos recién leídos.
- Un pendiente viejo no pisa algo más nuevo: si otro dispositivo editó después ese movimiento (`updatedAt`), gana el más reciente; si lo borró, no revive.
- Si el servidor no responde en 8 segundos se muestra la copia local, y se actualiza sola cuando responda.
- En un dispositivo **sin copia local** (primera vez) y sin señal, se mantiene lo de hoy: avisa y no guarda nada.
- Restaurar un respaldo, importar de Monefy y borrar todos los movimientos sí exigen conexión; no van a la cola.
- Cerrar sesión borra la copia local, pero conserva los pendientes sin enviar.

### Abrir la app: primero el mes, luego el historial

1. **Para pintar Inicio**: apuntador, catálogo (cuentas, categorías, planes, beneficios), `balances`, y los meses desde el anterior en adelante. Aquí desaparece "Cargando…".
2. **En segundo plano, enseguida**: el resto de los meses.

Se carga en segundo plano y no solo al entrar a Evolución porque también lo necesitan la búsqueda, el Historial, los abonos de MSI, las tiendas sugeridas, el respaldo y "Eliminar cuenta" (que solo se permite si la cuenta no tiene movimientos).

**Saldos mientras falta historial.** Al cargar se calcula `lo que falta = balances − efecto(meses ya cargados)`, y se muestra `inicial + lo que falta + efecto(movimientos en memoria)`. Así registrar, editar o borrar en ese momento mueve bien el saldo. Al completarse, los saldos vuelven a salir solo de los movimientos y se comparan con el read model.

**Nada puede tomar un historial a medias por completo.** El store lleva `historyReady`; mientras sea `false`:

- Evolución, los abonos de MSI, Beneficios, la búsqueda y cualquier mes aún no cargado (en Inicio o Historial) muestran "Cargando…". El mes en curso se ve desde el inicio.
- Descargar el respaldo, importar de Monefy y borrar todos los movimientos esperan a que termine; copiar el respaldo pide volver a intentarlo.
- "Eliminar cuenta" no se ofrece.
- Guardar sigue siendo seguro: solo se mandan los registros que cambiaron, y un mes sin cargar no cuenta como borrado.
- Si el historial no se puede leer (sin señal), esas pantallas lo dicen y se reintenta solo. Nunca se muestran como vacías.

### Copia local y refresco

- Copia por documento en IndexedDB (base `state` existente, claves `cloud:{uid}:…`), escrita **solo con datos leídos del servidor**. Los pendientes van aparte.
- Con copia, se consulta solo `updatedAt > último visto` (con 10 min de traslape, sin pasar de cuando nació el juego de datos: si no, recién migrado se releería todo en cada apertura) y se leen de ella primero los meses recientes y luego el resto.
- Siempre `getDocFromServer` / `getDocsFromServer`: `getDocs` sin señal devuelve **vacío sin error**, justo la confusión que ya borró datos una vez.
- **El read model sirve de comprobación.** Con el historial completo, si no coincide con los meses se tira la copia local y se relee todo; si aún difiere, se repara en una transacción que relee los meses.
- Se quita la doble lectura actual del arranque (`migrateToFirestore` y luego `hydrate`).
- Al volver a primer plano se refresca con la misma consulta, si no hay cambios pendientes. No se usa `onSnapshot`.

### Migración (automática, una vez, al abrir la versión nueva)

1. Leer apuntador y blob. Si una lectura falla, no se escribe nada.
2. Escribir el juego nuevo por partes.
3. Releerlo del servidor y comparar con el blob: mismos registros campo por campo, mismos saldos, mismo avance de MSI.
4. En una transacción: confirmar que el blob no cambió y que nadie migró antes, y escribir el apuntador.

Si algo falla antes del paso 4, la app **sigue trabajando con el blob como hoy** y reintenta al siguiente arranque. El blob nunca se modifica ni se borra.

### Reglas e índices

- `users/{uid}`: el dueño lee; escribe solo mientras **no** exista `meta/current`. Una pestaña vieja recibe error al guardar en vez de perder el cambio en silencio.
- Subcolecciones: solo el dueño, `updatedAt == request.time` obligatorio en los datos, y **nadie puede borrar documentos** desde la app.
- `firestore.indexes.json` nuevo: sin índices para `transactions`, `records` y `order`.

### Respaldo por correo

`scripts/email-backup` lee el apuntador y arma el estado desde los meses; sin apuntador, lee el blob. Sirve antes y después de migrar, y va en el mismo commit.

## Archivos

- Nuevos:
  - `src/shared/domain/effect.ts`: `efecto()`.
  - `src/shared/domain/state-diff.ts`: qué registros cambiaron.
  - `src/shared/infrastructure/cloud/`: `layout.ts` (estado ↔ documentos, puro), `cloud-state-repository.ts`, `local-copy.ts` (la copia y la cola de pendientes).
  - `src/app/cloud-sync.ts`: la fila de guardados, reintentos y refresco. `src/shared/ui/history-pending.tsx`: el "Cargando…".
  - `scripts/email-backup/read-state.mjs`; `src/test/fake-cloud.ts` para probar el store sin Firestore.
  - `firestore.indexes.json`, `firebase.json`, `test/emulator/`.
- Modificados:
  - `ports.ts`: `StateRepository` gana una parte opcional, `cloud` (`loadRecent`, `pull`, `saveChanges`, `stash`); `load`/`save` no cambian, así el modo local y los tests existentes siguen igual.
  - `repositories.ts`, `in-memory.ts`, `dependencies.ts`, `persistence.ts`, `hydrate.ts`, `migrate-to-firestore.ts`, `data-slice.ts`, `backup-slice.ts`, `auth.ts`.
  - `firestore.rules`, `scripts/email-backup/{index,lib,lib.test}.mjs`, `package.json` (script `test:emulator`).
  - `CLAUDE.md`, `README.md`, tareas y planes relacionados.
- `computeBalances` y `computePlanProgress` aceptan lo que falta como parámetro opcional; los containers de Inicio, Cuentas, MSI, Historial, Evolución, Beneficios y del formulario respetan `historyReady`.
- Sin cambios: diseño de las pantallas, reglas de negocio, formato del respaldo, modo local.

## Verificación

1. `npm test` (los 190 de regresión sin editar), `npm run typecheck`, `npm run build`.
2. Unitarios: `efecto()` contra `computeAccountBalance` y `computePlanProgress` con todos los tipos; ida y vuelta de `layout`; diff; cola de guardado y refresco; y registrar, editar y borrar **antes** de que termine de cargar el historial: mismo saldo antes y después, sin duplicados.
3. Emulador de Firestore, con el SDK y las reglas reales: todos los casos de "Pruebas que no pueden faltar", restauración cortada a la mitad, copia local dañada y app vieja escribiendo tras migrar.
   - **Mala conexión**: registrar sin señal, cerrar y reabrir; confirmación perdida; corte durante la migración; servidor que no responde; pendiente viejo contra edición más nueva. En todos, el historial queda completo.
4. **Ensayo con el respaldo real del 22 de diciembre, solo en el emulador local**: migrar, comparar los 16,719 movimientos y todos los saldos, y medir contra la versión actual el tiempo hasta ver Inicio, el historial completo y un guardado. Si ver Inicio sale más lento, se corrige antes de publicar.
5. La app en el navegador contra el emulador: crear, editar, borrar, cambiar de mes, restaurar, y registrar con la red cortada.

**Descargas que necesito para el emulador** (no hay Java en esta PC): un JRE portable de Eclipse Temurin (adoptium.net, ~50 MB) y el emulador oficial con `firebase-tools` (npm/Google, ~150 MB en total). El JRE va a una carpeta temporal, sin instalarse en el sistema.

## Publicación (cada paso con tu visto bueno)

1. Publicar reglas e índices en Firebase. Son compatibles con la app actual.
2. Bajar un respaldo fresco desde Ajustes.
3. Commit y push a `refactor`, que despliega solo.
4. **Abrir primero en la PC** con buena conexión: esa apertura migra y tarda más, una sola vez. Luego recargar en el celular.
5. Comparar saldos y correr a mano el respaldo por correo para confirmar que trae los datos nuevos.

**Marcha atrás:** antes de migrar, basta con volver a la versión anterior. Después, se borra `meta/current` en la consola y se vuelve a la versión anterior con el blob intacto; lo registrado tras migrar se recupera exportando antes un respaldo.

## Publicación: lo ya hecho

- **23 de diciembre de 2026**: publicadas en la consola `firestore.rules` y las cuatro exenciones de `firestore.indexes.json`.
- Al compararlas con las publicadas apareció que el proyecto es compartido con Tareas y Hábitos, cosa que este repo no decía. Se cambió solo el bloque de Hilo. Las reglas nuevas se copiaron también a `my-todo-list` y `habit-tracker`: publicar una copia vieja dejaría a Hilo sin acceso a sus datos (no los borraría).

- Desplegada la app y migrados los datos reales al abrirla en la PC: mismo saldo total que el respaldo de ese día. El respaldo por correo, corrido a mano, ya leyó el formato nuevo con los 16,721 movimientos.

## Resultados

Ensayo con el respaldo del 22 de diciembre, contra el emulador local: los 16,719 movimientos, las 18 cuentas y los 26 planes MSI quedaron idénticos, con los mismos saldos al centavo.

Tiempos en el navegador, medianas **sin latencia de red** (sirven para comparar, no como tiempos reales):

| | Antes | Ahora |
| --- | --- | --- |
| Ver Inicio, con copia local | 79 ms | 27 ms |
| Ver Inicio, primera vez en un dispositivo | 79 ms | 45 ms |
| Historial completo, con copia local | (incluido arriba) | 94 ms |
| Historial completo, primera vez | (incluido arriba) | 480 ms, en segundo plano |

La migración tardó unos 4 segundos, una sola vez.
