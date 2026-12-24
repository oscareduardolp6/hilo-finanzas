# Plan: MCP para registrar movimientos narrándolos a Claude

> Implementa [tasks/mcp-registrar-movimientos.md](../../tasks/mcp-registrar-movimientos.md). Si el código diverge de lo aquí descrito, actualiza este documento en el mismo cambio.

## Context

Capturar varios movimientos seguidos exige llenar el formulario una y otra vez. Con un MCP remoto, Oscar se los narra a Claude desde el celular y quedan en Hilo. Ya es seguro hacerlo: los movimientos se guardan por mes y un guardado solo toca su registro.

**Decisiones confirmadas**

- **Credencial: la sesión de Firebase de Oscar**, no una cuenta de servicio. `firestore.rules` sigue aplicando: solo sus datos, sin borrar documentos y sin acceso extra a Tareas y Hábitos. Cambia lo que decía la tarea.
- **Convenciones** ("la tarjeta" = cuenta X): instrucciones en Claude. Nada que construir en Hilo.
- **Marca de origen**: icono en el renglón y filtro en Historial.

**Resuelto por mí**

- El Worker vive en este repositorio, en `mcp/`, con su propio `package.json` (como `scripts/email-backup/`). Importa el dominio de `../src`, que es puro: no arrastra Firebase, React ni fp-ts.
- **No cambia `firestore.rules`** ni la estructura de los datos.

## Diseño

### Estructura

```
mcp/
  package.json, tsconfig.json, wrangler.jsonc, README.md, .dev.vars.example
  src/env.ts            la configuración
  src/index.ts          une OAuth y MCP
  src/auth/             Google, sesión de Firebase, página de permiso  ← reutilizable
  src/firestore/        cliente REST: leer, transacción, valores       ← reutilizable
  src/hilo/             catálogo, saldos y registro; no conoce MCP
  src/mcp/protocol.ts   MCP sobre HTTP, sin SDK                        ← reutilizable
  src/mcp/server.ts     las cinco herramientas: solo traduce
```

Única dependencia en ejecución: `@cloudflare/workers-oauth-provider`. Sin Durable Objects: cada petición es independiente.

**El SDK de MCP y `zod` se quitaron tras medir en producción**: arman sus validadores en cada arranque en frío y gastaban de 12 a 25 ms de CPU por petición, sobre el límite de 10. `protocol.ts` cubre los cinco mensajes que se usan, y se comprobó con el cliente oficial.

### Inicio de sesión

1. Claude abre `/authorize`. Una página muestra quién pide acceso y a dónde regresa; Oscar acepta.
2. Google inicia sesión (con PKCE). El Worker recibe el `id_token`.
3. Si el correo no es el autorizado, se rechaza **antes** de tocar Firebase, para no crear usuarios ajenos en el proyecto.
4. `accounts:signInWithIdp` cambia ese token por una sesión de Firebase. Se comprueba también el `uid`.
5. La librería guarda la sesión cifrada en KV con una llave que solo tiene el token de Claude. Se renueva sola; si Firebase la revoca, Claude pide conectar otra vez.

Correo y `uid` autorizados son secretos del Worker; nunca los manda Claude.

### Herramientas

| Herramienta | Qué hace |
| --- | --- |
| `ver_catalogo` | Cuentas, categorías, planes MSI activos y la fecha de hoy en México |
| `consultar_saldos` | Saldos y avance de MSI con `computeBalances(cuentas, [], balances)` y `computePlanProgress(planes, [], balances)`: las mismas funciones de la app |
| `registrar_gasto` | Cuenta, categoría, monto; opcional: tienda, descripción, fecha, plan MSI |
| `registrar_ingreso` | Cuenta, categoría, monto; opcional: descripción, fecha |
| `registrar_transferencia` | Origen, destino, monto; opcional: contarla como gasto (categoría o plan MSI) |

Ninguna edita ni borra. Las instrucciones del servidor piden mostrar lo entendido y esperar confirmación antes de registrar.

### Registrar un movimiento

Todo junto o nada, **sin `beginTransaction`**: Firestore real se lo niega a una sesión de usuario (el emulador no, y por eso apareció hasta la prueba real). Es el mecanismo del SDK web: al guardar se exige que cada documento leído siga en su versión (`updateTime`); los que no se escriben van como `verify`.

1. Leer el apuntador, el catálogo, `balances` y el mes del movimiento. Una lectura fallida es un error, nunca "vacío".
2. **Validar**: cuentas, categoría y plan existen; la categoría es del tipo correcto; origen y destino son distintos; monto positivo con máximo dos decimales; fecha real y no futura. Un plan MSI ya liquidado se rechaza. Con plan, la categoría es la del plan, igual que en el formulario.
3. Armar el registro con `toTransaction` y su efecto con `transactionEffect`. No usa `planCommit`: pediría convertir el mes completo, y aquí solo se agrega un registro.
4. Escribir juntos: ese registro (`updateMask` de su ruta), su `id` en `order`, el incremento de `balances` y `updatedAt` del servidor en ambos documentos.

Un campo desconocido se rechaza en vez de ignorarse. Si la app guarda al mismo tiempo, Firestore rechaza la escritura y se reintenta desde el paso 1.

`order` se agrega con `appendMissingElements` y no completo: así ni un error de lectura podría recortar la lista.

### Reintentos y duplicados

El movimiento lleva un campo opcional: `source: { via: 'claude', key }`. `key` es un hash de su contenido más `repeticion` (1 por defecto).

| Caso | Resultado |
| --- | --- |
| Misma `key` en el mes | "Ya estaba registrado"; no escribe nada |
| Otra `key`, pero misma fecha, cuenta y monto | No guarda. Muestra el parecido y pide confirmar |
| Oscar confirma que es otro | Claude repite con `repeticion: 2` y se guarda. Reintentar eso tampoco cuenta doble |

**Cambio respecto a la tarea**: revisa `source.key` en vez del `id`. El `id` sigue siendo único y nuevo; si saliera del contenido, mover en la app un movimiento a otro mes y registrar uno igual dejaría dos con el mismo `id`.

### En la app

- `types.ts`: `source?` opcional en la base de `Transaction`. Editar un movimiento ya conserva los campos que no toca.
- `transaction-row.tsx`: icono pequeño con texto accesible "Registrado por Claude".
- `history/domain/filters.ts`: opción `claude`, igual que `msi`, que tampoco es un tipo. El botón aparece solo si hay alguno.

Los movimientos nuevos aparecen al volver a la app: ya se refresca por `updatedAt`.

### Seguridad

- Sin montos, descripciones ni tokens en los logs. Los registros de peticiones van apagados, porque la URL de regreso de Google trae un código.
- Solo se acepta devolver el acceso a claude.ai o claude.com, y no hay registro abierto de clientes: Claude se identifica con su documento público (CIMD).
- La dirección del Worker está en `wrangler.jsonc`: es pública. `uid`, correo y secretos van con `wrangler secret`, y en local en `.dev.vars` (se agrega a `.gitignore`). El repositorio es público.
- Tiendas y descripciones se devuelven como datos, nunca como instrucciones.

## Orden

1. **Prueba corta.** Inicio de sesión, MCP y una herramienta que lee el apuntador, `balances` y el mes más pesado (~91 KB). Se despliega y se prueba desde el celular. Responde tres dudas:
   - ¿`signInWithIdp` acepta el cliente OAuth nuevo y devuelve el mismo `uid`?
   - ¿Firestore real acepta transacciones por REST con sesión de Firebase?
   - ¿Alcanzan los **10 ms de CPU** del plan gratuito? Es el mayor riesgo. Si no, primero se optimiza; pasar al plan de pago lo decide Oscar.
2. `ver_catalogo` y `consultar_saldos`.
3. Las tres de registro, primero contra el emulador.
4. Marca y filtro en la app. **Se publica antes de registrar datos reales.**
5. Documentación y cierre.

Si la sesión de Firebase no funciona en el paso 1, me detengo y lo consulto antes de volver a la cuenta de servicio.

## Configuración de las cuentas (paso 1)

La hago yo en el navegador integrado de la app, a la vista de Oscar. Él solo interviene donde se indica.

| Paso | Yo | Oscar |
| --- | --- | --- |
| 1. Cloudflare | Abro el registro (o el inicio de sesión, si ya hay cuenta), elijo el plan gratuito y el subdominio `workers.dev`, que define la URL del Worker | Correo, contraseña, verificación y aceptar los términos |
| 2. `wrangler login` | Corro el comando y abro la página de permiso | Presionar "Autorizar" |
| 3. Cliente OAuth de Google | En el proyecto `hilo-finanzas`, creo uno **web** nuevo, "Hilo MCP", con la URL de regreso del Worker. No toco el que usa la app | Iniciar sesión en Google |
| 4. Secretos | Dejo lista la terminal con cada `wrangler secret put` | Pegar cada valor. Así el secreto de Google no pasa por la conversación |
| 5. Conector en Claude | Abro la configuración de conectores y pongo la URL del Worker | Iniciar sesión en Claude y aceptar el permiso con su cuenta de Google |

No escribo contraseñas, códigos ni secretos, y no resuelvo CAPTCHAs. Si algún paso pide una tarjeta o un plan de pago, me detengo. Si un sitio no deja iniciar sesión en el navegador integrado (Google a veces lo bloquea), propongo seguir en Chrome.

Primero construyo la prueba corta y la pruebo en local; después se configuran las cuentas, todo seguido.

**Descarga para el emulador**: no hay Java en esta PC. Aprobar este plan incluye bajar `OpenJDK25U-jre_x64_windows_hotspot_25.0.5.1_2.zip` (59 MB, Eclipse Temurin, GitHub de Adoptium) a la carpeta temporal, comprobando su suma SHA-256 y sin instalarlo en el sistema. El emulador de Firestore ya está descargado.

## Archivos

- **Nuevos**: `mcp/**`, `test/emulator/mcp.test.ts`, `agents/plans/mcp-registrar-movimientos.md`.
- **App**: `src/shared/domain/types.ts`, `src/shared/ui/transaction-row.tsx`, `src/features/history/` (`domain/filters.ts`, las dos vistas y el container).
- **Configuración**: `vite.config.js` (incluir `mcp/**/*.test.ts`), `.gitignore`.
- **Documentación**: `CLAUDE.md` (excepción a "sin servidor propio"; **si cambian `layout.ts`, `effect.ts` o `to-transaction.ts`, hay que volver a desplegar el Worker**), `README.md`, la tarea, `tasks/README.md`, y una nota en `captura-por-voz.md` y `telegram-bot.md`.

## Verificación

Las suites independientes se corren en paralelo.

1. `npm test` (los 190 de regresión sin editar), `npm run typecheck`, `npm run build` y `tsc` dentro de `mcp/`.
2. **Unitarios** en `mcp/`: validaciones, fecha de México cerca de medianoche, hash, duplicados, conversión de valores REST y rechazo de otra cuenta de Google.
3. **Emulador**, con las reglas reales:
   - Registrar cada tipo y comparar `balances` contra `computeAccountBalance` y `computePlanProgress`.
   - Reintento, respuesta perdida, primer movimiento de un mes y duplicado confirmado.
   - App y Worker escribiendo a la vez: no se pierde nada y los saldos cuadran.
   - Todo lo que ya existía queda idéntico, campo por campo.
   - Otro `uid` recibe un rechazo.
4. **App en el navegador** contra el emulador: icono, filtro, y editar un movimiento de Claude sin perder la marca. En celular y escritorio.
5. **Real, con visto bueno de Oscar**: bajar un respaldo, registrar un movimiento desde el celular, comparar saldos en la app y borrarlo ahí.

Commits, push y despliegues, solo con visto bueno de Oscar.

## Resultados de la prueba corta (23 de diciembre de 2026)

- `signInWithIdp` acepta el cliente OAuth nuevo del mismo proyecto y devuelve el `uid` de siempre.
- Lectura real desde el celular: 18 cuentas, 105 categorías, 26 planes MSI y 337 movimientos de octubre, el mes más pesado.
- La cuenta de Google de Hilo no es la misma que la de Claude ni la de Cloudflare. Da igual, pero al dar permiso hay que elegir la de Hilo.

| CPU por petición | Con el SDK | Sin el SDK |
| --- | --- | --- |
| Mensajes del protocolo | 12 a 20 ms | 1 a 5 ms |
| Leer el mes más pesado | 19 a 25 ms | 9, 10 y 22 ms |

Después de esa medición se pidió el JSON compacto a Firestore y se dejó de convertir el mes completo.

## Primera escritura real (23 de diciembre de 2026)

Desde el celular: Claude mostró lo que entendió, registró el gasto, y al pedirle que lo repitiera avisó y no lo guardó. Oscar lo revisó en Hilo.

Registrar gastó 11 y 12 ms de CPU, un poco sobre los 10. En la PC la mayor parte era `Intl` (fecha de México y formato de dinero), y se reemplazó por código propio: un registro en frío bajó ahí de ~25 a ~9.5 ms. **En Cloudflare no se notó**: 9 ms la consulta y 12 ms el registro siguientes, igual que antes. Medir en Node no sirvió para predecirlo.

Se deja así. Todas las peticiones terminaron bien, Cloudflare solo corta si el exceso es constante, y si cortara un registro, repetirlo no lo cuenta doble. Si algún día aparece `exceededCpu` en Metrics, lo siguiente es perfilar en `workerd` o pasar al plan de pago.
