# Plan: consolidar gastos pendientes de transferencia

> Implementa [tasks/consolidar-gastos-pendientes.md](../../tasks/consolidar-gastos-pendientes.md). **Estado: implementada.** Si el código diverge de lo aquí descrito, actualiza este documento en el mismo cambio.

## Context

Oscar paga con tarjeta de crédito y aparta ese dinero: transfiere el mismo monto de su apartado de débito a Mercado Pago, para que genere rendimientos hasta que toque pagar la tarjeta. En Hilo eso es una transferencia marcada como gasto.

El problema es el momento. En el cine le narra a Claude "200 de palomitas con la American Express", pero la transferencia en el banco la hace hasta la noche. Falta registrar el gasto ya, saber cuánto debe transferir en total y marcarlo como hecho de un jalón.

**Decisiones confirmadas**

- **El gasto cuenta desde que se registra; los saldos se mueven al consolidar.** Mientras tanto, Hilo coincide con el banco.
- **Se consolida solo en la app.** Claude registra pendientes y dice cuánto falta transferir. El MCP sigue sin editar ni borrar.
- **Las convenciones** (qué tarjeta implica qué origen y destino) van en la skill de Claude, no en Hilo.

**Resuelto por mí**

- Un pendiente es una transferencia normal con una marca, no una colección nueva: ya sabe origen, destino, categoría, desglose y MSI.
- Consolidar **no crea otro movimiento**: quita la marca. Crear una transferencia de $240 contaría el dinero dos veces.
- Conserva la fecha de la compra, así el gasto queda en su día y en su mes.
- Cualquier transferencia puede quedar pendiente, cuente como gasto o no. Un gasto normal no: no hay nada que transferir.
- Un abono a MSI pendiente ya cuenta en el avance del plan, igual que cuenta como gasto. La marca solo detiene saldos de cuentas.

## Diseño

### Dato y saldos

- `src/shared/domain/types.ts`: `TransferTransaction` gana `pending?: boolean | null`. Ausente = ya transferida, así que nada de lo guardado cambia.
- `src/shared/domain/pending.ts` (nuevo): `isPending(t)`, verdadero solo en una transferencia con `pending === true`.
- `src/shared/domain/effect.ts` y `src/features/accounts/domain/balance.ts`: una transferencia pendiente no mueve cuentas. `computePlanProgress` no cambia. Los tres deben seguir coincidiendo.
- Consolidar cambia el efecto del registro de cero a origen/destino, y `planCommit` ya calcula esa diferencia para `balances`. No cambian `layout.ts`, `firestore.rules`, el respaldo ni Evolución (una transferencia nunca mueve el total).
- `to-transaction.ts` y `form.ts`: `pending` pasa del borrador al movimiento solo si el borrador lo trae. Un movimiento que nunca lo usó conserva su forma exacta, y apagarlo al editar escribe `false`.

### Feature nueva: `src/features/consolidation/`

- `domain/routes.ts`: `computePendingRoutes(transactions)` agrupa los pendientes por origen → destino, con total en centavos y sus movimientos por fecha.
- `application/consolidate.ts`: `ReaderIO` que recibe ids, pone `pending: false` y sella `updatedAt`. Ignora los que no estén pendientes.
- `store/consolidation-slice.ts`: acción `consolidate(ids)`, con aviso "3 movimientos consolidados".
- `ui/`: container y hoja "Por transferir".

### En la app

```
Inicio                              Hoja "Por transferir"
┌──────────────────────────────┐    Apartado → Mercado Pago      $240.00
│ Por transferir       $240.00 │    [x] Palomitas · 24 dic       $200.00
│ 3 movimientos             >  │    [x] Agua · 24 dic             $20.00
└──────────────────────────────┘    [x] Dulces · 24 dic           $20.00
                                    [      Ya transferí $240.00       ]
```

- **Inicio**: tarjeta bajo el resumen, en móvil y escritorio, solo si hay pendientes. No depende del mes que se mira.
- **Hoja**: un bloque por ruta. Todo viene marcado; se puede desmarcar lo que aún no se transfirió, y el total y el botón se ajustan.
- Mientras carga el historial viejo, la hoja avisa que pueden faltar pendientes anteriores. Consolidar lo que se ve es seguro: actúa por id.
- **Formulario de transferencia**: interruptor "Aún no la hago". Sirve para crear pendientes a mano y para deshacer una consolidación equivocada.
- **Renglón**: marca "Por transferir". **Historial**: filtro "Por transferir", visible solo si hay alguno, igual que "De Claude".
- Con saldos ocultos, también se ocultan estos montos.
- Tras consolidar una parte, lo que se había desmarcado sigue desmarcado, y el botón queda desactivado hasta elegir algo.

### En el MCP

- `registrar_transferencia` acepta `pendiente: true`. La respuesta aclara que los saldos se mueven al consolidar en Hilo.
- Herramienta nueva de solo lectura, `consultar_pendientes`: total por ruta y detalle. Lee el mes en curso y los dos anteriores, y dice qué periodo revisó. La marca se mira antes de convertir cada movimiento, para cuidar la CPU.
- `buscar_movimientos` indica cuáles están pendientes.
- Las instrucciones explican cuándo usar `pendiente` y que consolidar se hace en la app.
- Dos compras del mismo monto, ruta y día (agua de $20 y dulces de $20) activan el aviso de posible duplicado de siempre: Claude pregunta y repite con `repeticion: 2`.
- La huella contra duplicados no cambia para lo que no es pendiente. Repetir un registro ya consolidado sigue respondiendo "ya estaba registrado".

## Orden

1. Marcar la tarea `en-progreso` y copiar este plan a `agents/plans/consolidar-gastos-pendientes.md`.
2. Dominio y saldos, con tests primero.
3. Feature `consolidation`, formulario, renglón, Inicio e Historial.
4. MCP.
5. Verificación, documentación y cierre.

**Al publicar, primero la app y después el Worker.** Una versión vieja de la app no conoce la marca y "corregiría" los saldos. Por lo mismo, hay que recargar Hilo en los dispositivos abiertos antes de registrar el primer pendiente. Commit, push y despliegue solo con visto bueno de Oscar.

## Archivos

- **Nuevos**: `src/features/consolidation/**`, `src/shared/domain/pending.ts`, `agents/plans/consolidar-gastos-pendientes.md`.
- **Dominio**: `types.ts`, `effect.ts`, `balance.ts`, `form.ts`, `to-transaction.ts`, `history/domain/filters.ts`.
- **UI y store**: `HomeContainer`, `HomeView`, `HomeViewDesktop`, `AddTransactionSheet`, `transaction-row.tsx`, `Shells.tsx`, `ui-slice.ts`, `store/index.ts`.
- **MCP**: `mcp/src/hilo/register.ts`, `analysis.ts`, `pending.ts` (nuevo), `mcp/src/mcp/server.ts`, `mcp/README.md`.
- **Documentación**: `CLAUDE.md`, `tasks/consolidar-gastos-pendientes.md`, `tasks/README.md`, y una nota en `tasks/gastos-desde-notificaciones.md` (ya existe el "pendiente" del que dependía).

## Verificación

1. `npm test` (los 190 de regresión sin editar), `npm run typecheck`, `npm run build`, y `npm run typecheck` en `mcp/`.
2. **Tests nuevos**:
   - `effect.test.ts`: pendiente normal y pendiente con MSI coinciden con las pantallas.
   - El ejemplo del cine: 200 + 20 + 20 cuentan como gasto, no mueven saldos y dan 240 por transferir. Al consolidar se mueven, y el gasto no cambia.
   - Consolidar solo una parte, dos rutas distintas, y pendientes de otro mes.
   - Editar sin tocar la marca la conserva, y apagarla o encenderla funciona. También con pago dividido.
   - Tarjeta de Inicio, hoja y filtro, con `renderFeature`.
3. **Emulador** (`npm run test:emulator`), con las reglas reales: registrar un pendiente por el MCP deja `balances` intacto, consolidarlo desde la app lo mueve una sola vez, y un reintento no duplica. Usa el Java 25 que ya quedó en la carpeta temporal de una sesión anterior; no hay que descargar nada.
4. **Navegador**, en modo local y sin datos reales: crear tres pendientes, revisar Inicio, consolidar dos, recargar, y consolidar el resto. En móvil y escritorio.
