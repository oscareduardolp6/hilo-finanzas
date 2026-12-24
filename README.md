# Hilo

Control de gastos personal (UI en español de México, moneda MXN), como SPA de React con Firebase (Firestore + Auth) como backend de datos.

> **Arquitectura en capas.** El producto vivía en un solo componente de 4721 líneas; hoy está
> repartido en capas feature-first (TypeScript, fp-ts, zustand) bajo `src/app/`, `src/shared/` y
> `src/features/<f>/`. El porqué de cada decisión está en
> [agents/plans/layered-architecture.md](agents/plans/layered-architecture.md).
> [hilo-finanzas.jsx](hilo-finanzas.jsx) quedó como *barrel* de re-exports, que es lo que permitió
> hacer el refactor sin tocar una línea de los 190 tests de regresión.

## Requisitos

- Node.js 18 o superior (probado con Node 23) y npm.
- Un proyecto de Firebase propio (gratis, plan Spark) — ver el siguiente paso.

## Configurar tu propio proyecto de Firebase

La app pide iniciar sesión con Google antes de mostrar cualquier dato — sin esto no arranca.

1. Crea un proyecto en [console.firebase.google.com](https://console.firebase.google.com) (plan Spark, gratis).
2. **Authentication** → *Sign-in method* → habilita **Google**.
3. **Firestore Database** → créala en **modo producción** → pestaña *Reglas* → pega el contenido de [firestore.rules](firestore.rules) (deja tus datos bloqueados a tu propia cuenta). Si el proyecto lo comparten varias apps, como el de este repo, las reglas tienen que incluir las de todas. Las exenciones de índice de [firestore.indexes.json](firestore.indexes.json) se suben con `npx firebase-tools@16 deploy --only firestore` (también sube las reglas) o a mano en *Índices → Exenciones*; sin ellas la app funciona, pero cada guardado indexa de más.
4. **Configuración del proyecto** → agrega una **Web App** → copia el objeto de config.
5. Copia [.env.example](.env.example) a `.env.local` (ya está cubierto por `*.local` en `.gitignore`, nunca se sube) y pon ahí los 6 valores.

Sin `.env.local`, la pantalla de login truena visiblemente en la consola (Firebase se queja de un `apiKey` inválido) en vez de fallar en silencio.

## Ejecutar en local

```bash
npm install
npm run dev
```

Esto levanta un servidor de desarrollo con Vite (por defecto en `http://localhost:5173`) que monta el componente `App`.

Otros comandos disponibles:

```bash
npm run build      # build de producción a dist/
npm run preview    # sirve el build de dist/ para revisarlo localmente
npm run typecheck  # TypeScript (tsc --noEmit)
```

## Tests

```bash
npm test          # una pasada (Vitest)
npm run test:watch
npm run test:cov  # + cobertura sobre src/
```

`test/unit/` prueba la lógica pura y de negocio importada de `hilo-finanzas.jsx`
(totales, `planProgress`, formato de export/respaldo, importación de Monefy, OCR…).
`test/integration/` monta `<App/>` con React Testing Library y `fake-indexeddb` y
recorre los flujos críticos (alta/edición/borrado de movimientos, MSI, filtros y
buscador del historial, cuentas, respaldar, importar Monefy, escanear ticket) — con
una sesión de Google ya resuelta de mentira, ver `test/integration/helpers.jsx`.
Detalle y decisiones en [agents/plans/testing.md](agents/plans/testing.md).

### Probar contra el emulador

El guardado en Firestore y [firestore.rules](firestore.rules) se prueban aparte, contra el
emulador oficial (necesita **Java 25** o superior; no toca tu proyecto real):

```bash
npm run test:emulator   # levanta el emulador, corre test/emulator/ y lo apaga
```

Para usar la app en el navegador con datos de mentira: `npm run emulators` en una terminal y
`npm run dev:emulator` en otra. Y para ensayar una migración con un respaldo tuyo (se queda en
tu máquina), con el emulador corriendo:

```powershell
$env:HILO_RESPALDO = "C:/ruta/hilo-respaldo.json"; npx vitest run -c vitest.emulator.config.js rehearsal
```

Esas dos carpetas son la **red de regresión del refactor y no se tocan**. Los tests nuevos van junto
a la feature que prueban, en `src/**/*.test.{ts,tsx}`.

## Registrar movimientos y analizar gastos desde Claude (MCP)

[mcp/](mcp/) es un Worker de Cloudflare, opcional, para narrarle movimientos a Claude y que los registre en Hilo, o preguntarle en qué se va el dinero. La app no lo necesita. Cómo desplegarlo: [mcp/README.md](mcp/README.md).

## Deploy

La app está publicada como sitio estático en GitHub Pages: **https://oscareduardolp6.github.io/hilo-finanzas/**

El deploy es automático: [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) corre `npm run typecheck`, `npm test` y `npm run build`, y publica `dist/` en cada push a `refactor`; si cualquiera falla, sigue publicada la versión anterior. El `base` de Vite ([vite.config.js](vite.config.js)) está fijado a `/hilo-finanzas/` para que coincida con la ruta del *project page*; si el repo cambia de nombre, hay que actualizar ese valor.

El build necesita los 6 `VITE_FIREBASE_*` (ver arriba) — el workflow los toma de **GitHub → Settings → Secrets and variables → Actions**, con el mismo nombre que en `.env.example`.

## Guardado de datos

Con sesión de Google, los datos viven en **Firestore**: un documento por mes, más las cuentas, categorías y saldos (ver "Firestore layout" en [CLAUDE.md](CLAUDE.md)). Se sincronizan entre dispositivos con la misma sesión, y lo que registres sin señal se guarda en el dispositivo y se envía al reconectar. Sin sesión, la app funciona igual con los datos solo en ese navegador.

`indexedDbStateRepository` ([src/shared/infrastructure/indexed-db.ts](src/shared/infrastructure/indexed-db.ts)) sigue existiendo, pero solo como snapshot histórico de este dispositivo: al iniciar sesión por primera vez, si Firestore está vacío, se sube ese snapshot una sola vez (ver `src/app/application/migrate-to-firestore.ts`); si Firestore ya tiene datos, gana la nube. Para copias de seguridad manuales está Ajustes → **Respaldo de datos** (exporta todo a `.json` y restaura reemplazando). Más contexto en [CLAUDE.md](CLAUDE.md) y [tasks/backend-sync.md](tasks/backend-sync.md).

### Respaldo por correo cada 3 días

Cada 3 días, [.github/workflows/email-backup.yml](.github/workflows/email-backup.yml) lee tus datos de Firestore y te los manda por Gmail como `hilo-respaldo-AAAA-MM-DD.json`, que se restaura desde Ajustes → Respaldo. Corre en GitHub Actions sin llaves guardadas (Workload Identity Federation con una cuenta de servicio de solo lectura) y sin el plan Blaze. Secretos que necesita y cómo está armado: [agents/plans/respaldo-por-correo.md](agents/plans/respaldo-por-correo.md). Para probarlo a mano: pestaña **Actions → Respaldo por correo → Run workflow**.
