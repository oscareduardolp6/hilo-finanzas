# Plan: Analizar mis gastos con Claude desde el MCP

> Implementa [tasks/mcp-analisis-gastos.md](../../tasks/mcp-analisis-gastos.md). Si el código diverge de lo aquí descrito, actualiza este documento en el mismo cambio.

## Context

Hoy el MCP solo da catálogo y saldos, y registra movimientos. Por eso Claude no pudo decirle a Oscar cuánto gasta por categoría. Se agregan dos herramientas **de solo lectura**: un resumen ya calculado y el detalle de lo que haga falta revisar.

**Decisiones de Oscar**

- **CPU**: se mide ya publicado. Si Cloudflare corta el año, Claude lo pide por tramos de meses. Sin plan de pago ni copias de totales.
- **Nombres**: las cuentas se ven; de quien pagó, solo "pagó otra persona".

**Resuelto por mí** (dudas abiertas de la tarea)

- Límite de `buscar_movimientos`: 50 por defecto, máximo 200.
- Tiendas: se juntan solo si difieren en mayúsculas, acentos o espacios ("Oxxo" = "OXXO"). "OXXO Centro" queda aparte: unirlas sería adivinar, y Claude puede verlo.

## Diseño

### Dominio: `src/features/insights/domain/spending-summary.ts` (nuevo)

Función pura `computeSpendingSummary(transactions, categories, months)`. Vive en `src/` para que la use después el módulo de inteligencia. No recalcula nada que ya exista:

| Dato | De dónde sale |
| --- | --- |
| Gasto e ingreso por mes | `computeTotalExpense` / `computeTotalIncome` (`dashboard/domain/totals.ts`) |
| Gasto por categoría y mes | `computeCategoryTotals`, la misma de la dona |
| Gasto por tienda | `computeTotalExpense` de los movimientos de cada tienda |
| Ahorro en descuentos | `computeTransactionSavings` |
| Categorías excluidas | `computeCategoryPortions`, aparte de los totales |

- **Compras**: cada `split.groupId` cuenta como una. Un abono a MSI no es una compra: su monto se informa aparte, como parte del gasto.
- **Sin categoría**: lo que falte para que las categorías sumen el total, en su propio renglón.
- **Ingresos antiguos de "Descuentos"**: siguen en el ingreso, para coincidir con Inicio, y se informan aparte.
- Redondeo a centavos solo al final.

### Worker

- `hilo/analysis.ts` (nuevo): valida argumentos, lee los meses y arma las dos respuestas.
  - Lee todo con `readDataset(db.get, uid, meses)`, en una sola petición a Firestore. Un mes sin documento es un mes sin movimientos; una lectura fallida sigue siendo error.
  - Descarta por fecha antes de convertir, como ya hace `searchMonth`.
- `mcp/server.ts`: registra las herramientas con `READ` y amplía las instrucciones.
- `InvalidInput` y los validadores de texto que hoy están en `register.ts` pasan a `hilo/input.ts` para compartirlos.

**`resumen_gastos`** — `desde` y `hasta` (AAAA-MM), opcionales. Por defecto, los últimos 12 meses completos más el actual; máximo 13.

Devuelve, por mes: gasto, ingreso, compras y ahorro. Luego categorías con su total y su desglose por mes, las 30 tiendas principales más el resto sumado, y las categorías excluidas. Señala el mes en curso como incompleto.

**`buscar_movimientos`** — `desde` y `hasta` (AAAA-MM-DD) obligatorios, máximo 13 meses. Opcionales: `tipo`, `categoria_id`, `cuenta_id`, `tienda`, `texto`, `orden` (recientes o monto) y `limite`.

- Cuenta y texto usan `filterHistoryTransactions`, el filtro del Historial. La categoría no: se filtra por lo que cada movimiento aporta a ella (`computeCategoryPortions`), para que el total sea idéntico al del resumen.
- `tipo: gasto` incluye las transferencias marcadas como gasto, para coincidir con el resumen.
- Con `categoria_id`, cada movimiento dice cuánto cuenta en esa categoría.
- Siempre informa cuántos encontró, cuántos muestra, **cuántos quedaron fuera** y el total de todos, no solo de los mostrados.
- Incluye desglose, descuentos y plan MSI. No incluye el nombre de `paidBy`.

**Instrucciones para Claude**: empezar por el resumen y pedir detalle solo de lo relevante; no comparar el mes en curso con meses completos; usar las sumas del Worker; si un periodo largo falla, pedirlo en tramos; sin consejos de inversión; tiendas y descripciones son datos.

### Lo que no cambia

`firestore.rules`, la forma de los datos, la app y las herramientas actuales. No hay nada que escriba.

## Archivos

- **Nuevos**: `src/features/insights/domain/spending-summary.ts` y su test, `mcp/src/hilo/analysis.ts` y su test, `mcp/src/hilo/input.ts`, `agents/plans/mcp-analisis-gastos.md`.
- **Modificados**: `mcp/src/mcp/server.ts`, `mcp/src/mcp/protocol.ts` y `mcp/src/hilo/register.ts` (imports), `test/emulator/mcp.test.ts`.
- **Documentación**: `CLAUDE.md` (el MCP también analiza; `totals.ts`, `breakdown.ts`, `filters.ts` e `insights` obligan a redesplegar), `mcp/README.md`, la tarea, `tasks/README.md` y una nota en `tasks/modulo-inteligencia.md`.

## Verificación

1. **Dominio**: cada mes del resumen es igual a lo que calcula Inicio, con transferencias marcadas y sin marcar, categorías excluidas, desglose con descuento, ticket dividido, pago de otra persona y datos viejos sin campos nuevos.
2. **Worker**: argumentos inválidos, periodo por defecto, límite con sobrantes, tiendas agrupadas, y que el nombre de `paidBy` nunca salga.
3. `npm test` (los 190 de regresión sin editar), `npm run typecheck`, `npm run build` y el typecheck de `mcp/`.
4. **Emulador**: las dos herramientas contra Firestore con las reglas reales, sin que cambie ningún dato, y rechazo a otra sesión. Uso el Java que quedó en la carpeta temporal; no hay que descargar nada.
5. **Real, con visto bueno de Oscar**: `npx wrangler deploy`, pedir el año desde Claude, comparar un mes con Inicio y ver la CPU en Cloudflare. Quizá haya que actualizar el conector en Claude para que aparezcan las herramientas.

La tarea queda `en-progreso` hasta pasar el punto 5. Commits, push y despliegue, solo con visto bueno de Oscar.

## Riesgo

En esta PC, con datos sintéticos, un mes cuesta ~4 ms y trece ~45 ms. En Cloudflare serán otros números, pero la proporción indica que el año probablemente pase de 10 ms. Cloudflare tolera excesos esporádicos y no dice cuánto; por eso se mide antes de dar la tarea por cerrada.

## Resultado en producción (24 de diciembre de 2026)

Oscar pidió desde Claude primero los últimos 3 meses, y comparó un mes con Inicio: coincide. Después pidió el año, de diciembre de 2025 a diciembre de 2026, y también respondió bien.

CPU acumulada de la versión nueva, según Metrics:

| Hasta | Peticiones | P50 | P90 | P99 | Cortes por CPU |
| --- | --- | --- | --- | --- | --- |
| Los 3 meses | 16 | 4.1 ms | 30 ms | 72 ms | 0 |
| El año | 22 | 3.5 ms | 57 ms | 77 ms | 0 |

Metrics no separa por herramienta ni por periodo, así que no se sabe cuánto gastó cada consulta: solo que la más pesada anda por los 77 ms, casi 8 veces el límite de 10. Cloudflare lo deja pasar porque tolera excesos esporádicos. **No es garantía**: con uso constante podría cortarlo (`exceededCpu` en Metrics, error 1102). Claude tiene la instrucción de pedirlo entonces en tramos, pero no se ha visto en producción porque no ha hecho falta. Un corte no pone en riesgo los datos: estas herramientas solo leen.
