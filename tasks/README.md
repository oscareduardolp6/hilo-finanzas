# Tasks

Ideas y funcionalidades que queremos agregar a Hilo, una por archivo. No es un backlog formal con prioridades ni fechas — solo un lugar para anotar la idea antes de que se nos olvide y darle contexto a quien la vaya a implementar (humano o Claude).

## Tasks

| Task | Prioridad | Status |
| --- | --- | --- |
| [Guardar los movimientos por mes en Firestore](movimientos-por-mes-firestore.md) | 1 | Implementada |
| [MCP para registrar movimientos narrándolos a Claude](mcp-registrar-movimientos.md) | 1 | Implementada |
| [Analizar mis gastos con Claude desde el MCP](mcp-analisis-gastos.md) | 1 | Implementada |
| [Respaldo por correo cada 3 días](respaldo-por-correo.md) | 1 | Implementada |
| [Cuentas completas: agrupar los renglones de un ticket](cuentas-completas-tickets.md) | 1 | Implementada |
| [Escaneo de tickets que genera un movimiento desglosado (y tickets de varias fotos)](ocr-ticket-desglosado.md) | 2 | Implementada |
| [Al escanear un ticket, usar la fecha de hoy (no la del ticket)](fecha-de-hoy-en-ticket.md) | 2 | Implementada |
| [Pago dividido de un ticket (vales + TDC + otra persona)](pago-dividido.md) | 2 | Implementada |
| [Excluir categorías del balance general](excluir-categorias-del-balance.md) | 2 | Implementada |
| [Cuentas predeterminadas para gastos y transferencias](cuentas-predeterminadas.md) | 2 | Implementada |
| [Búsqueda del historial rápida y con autocompletado propio](busqueda-historial-rapida.md) | 1 | Implementada |
| [Límite al autocomplete del buscador de historial](limite-autocomplete-busqueda-historial.md) | 1 | Implementada |
| [Visualización de escritorio](desktop-view.md) | 1 | Implementada |
| [Migrar a IndexedDB (o similar) para guardado local](local-storage-migration.md) | 2 | Implementada |
| [Sincronización automática con backend (Firebase)](backend-sync.md) | 2 | Implementada |
| [Modo local: usar la app sin iniciar sesión](modo-local-sin-login.md) | 2 | Implementada |
| [Instalar como PWA](pwa-install.md) | 3 | Implementada |
| [Buscador en el historial](buscador-historial.md) | 3 | Implementada |
| [Filtro por cuenta en el historial](filtro-cuenta-historial.md) | 3 | Implementada |
| [Conservar el monto al cambiar entre gasto / ingreso / transferencia](cantidad-persiste-al-cambiar-tipo.md) | 4 | Implementada |
| [Sincronizar escritorio y móvil](desktop-mobile-sync.md) | 4 | Implementada |
| [Sincronización incremental (delta) entre dispositivos](sync-incremental.md) | 5 | Implementada |
| [Campos de producto en transferencias marcadas como gasto](campos-producto-en-transferencia-gasto.md) | 5 | Implementada |
| [Evolución del saldo por plazos](evolucion-saldo.md) | 3 | Implementada |
| [Transferencias marcables como ingreso (beneficios de promociones)](transferencia-marcada-como-ingreso.md) | 5 | Pendiente |
| [Modo de presupuesto](budget-mode.md) | 5 | Pendiente |
| [Versionado de la app y changelog público](versionado-y-changelog.md) | 5 | Pendiente |
| [Métricas / analíticas de uso de la web](analiticas-web.md) | 6 | Pendiente |
| [Importar backups de Monefy](monefy-import.md) | 6 | Implementada |
| [Convención de Oscar en la importación de Monefy](monefy-import-oscar-convention.md) | 6 | Implementada |
| [Validar quién pagaría por la app](validar-disposicion-a-pagar.md) | 7 | Pendiente |
| [Reconocimiento de tickets de súper](receipt-ocr.md) | 7 | Implementada |
| [Agregar testing](testing.md) | 8 | Implementada |
| [Buscador de cuentas](buscador-de-cuentas.md) | 9 | Implementada |
| [Input de voz tipo "Ramble" para registrar gastos](captura-por-voz.md) | 10 | Pendiente |
| [Módulo de inteligencia: análisis con IA de los últimos 6 meses](modulo-inteligencia.md) | 10 | Pendiente |
| [Acceso rápido en la cortina de accesos rápidos de Android](acceso-rapido-android.md) | 12 | Pendiente |
| [Soporte multiidioma (agregar inglés)](multiidioma.md) | 13 | Pendiente |
| [Flujo para consolidar gastos pendientes de transferencia](consolidar-gastos-pendientes.md) | 14 | Implementada |
| [Reaccionar a gastos detectados en notificaciones](gastos-desde-notificaciones.md) | 14 | Pendiente |
| [Módulo de gasolina: rendimiento y dónde he cargado](gasolina-tracking.md) | 15 | Pendiente |
| [Modo comprador: dónde me conviene comprar](comparador-precios.md) | 15 | Pendiente |
| [Ocultar / mostrar saldos](ocultar-saldos.md) | 16 | Implementada |
| [Seguimiento de beneficios y recompensas de tarjetas de crédito](beneficios-tarjetas.md) | 17 | Implementada |
| [Finalizar manualmente un plan de MSI](msi-finalizar-manualmente.md) | 18 | Implementada |
| [Refactorizar hacia una arquitectura en capas](layered-architecture.md) | 20 | Implementada |
| [Aplicación móvil nativa](app-movil-nativa.md) | 21 | Pendiente |
| [Chat de Telegram para registrar gastos](telegram-bot.md) | 25 | Pendiente |

## Formato

Cada archivo lleva un frontmatter con dos propiedades:

```yaml
---
status: pendiente   # pendiente / en-progreso / implementada
priority: 1         # número entero, 1 = más urgente
---
```

Debajo del frontmatter, el contenido es libre, pero conviene incluir: qué problema resuelve, cómo se vería a alto nivel, y cualquier duda abierta o decisión pendiente. Si cambias `status` o `priority` de una task, actualiza también la tabla de arriba.
