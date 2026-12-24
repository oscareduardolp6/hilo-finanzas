# MCP de Hilo

Servidor MCP remoto (Cloudflare Workers) para narrarle movimientos a Claude, también desde el celular, y que los registre en Hilo, y para preguntarle por los gastos. Solo agrega y consulta: no edita ni borra. También registra transferencias pendientes y dice cuánto falta transferir; marcarlas como hechas es solo en la app. El porqué de cada decisión está en los planes de [registro](../agents/plans/mcp-registrar-movimientos.md) y de [análisis](../agents/plans/mcp-analisis-gastos.md).

**La app no depende de esto.** Si el Worker se cae, solo se pierde la narración.

## Cómo está armado

| Carpeta | Qué hace | ¿Sirve para otro proyecto? |
| --- | --- | --- |
| `src/auth/` | Permiso, Google y sesión de Firebase | Sí |
| `src/firestore/` | Cliente REST con transacciones | Sí |
| `src/mcp/protocol.ts` | El protocolo MCP, sin SDK | Sí |
| `src/hilo/` | Catálogo, saldos, registro y análisis | No |
| `src/mcp/server.ts` | Las ocho herramientas | No |

El dominio (`toTransaction`, `transactionEffect`, `layout.ts`, los totales de Inicio…) se importa de `../src`. **Si cambia allá, hay que volver a desplegar aquí**, o el Worker seguirá con las reglas viejas.

## Desplegar

```bash
npm install
npm run typecheck
npx wrangler deploy
```

La primera vez, además:

1. `npx wrangler login --scopes account:read user:read workers:write workers_scripts:write workers_kv:write workers_tail:read`. Sin `--scopes` pide permisos de más, incluida la facturación.
2. Pon tu dirección en `PUBLIC_URL` de `wrangler.jsonc`.
3. En Google Cloud, en el **mismo proyecto que Firebase**, crea un cliente OAuth web con `PUBLIC_URL/callback` como URI de redireccionamiento.
4. Guarda cada secreto de [.dev.vars.example](.dev.vars.example) con `npx wrangler secret put NOMBRE`.
5. En Claude (web o escritorio): Plugins → Agregar → conector personalizado, con `PUBLIC_URL/mcp`. Al dar permiso, entra con la cuenta de Google **con la que usas Hilo**.

## Probar

Los unitarios corren con el `npm test` de la raíz; el registro contra Firestore, con `npm run test:emulator` ([test/emulator/mcp.test.ts](../test/emulator/mcp.test.ts)).

El emulador es más permisivo que producción: acepta `beginTransaction` con sesión de usuario, y Firestore real lo niega.

## CPU

El plan gratuito da 10 ms por petición. Se ve en Cloudflare → Workers → hilo-mcp → Metrics. Un Worker con tan poco uso casi siempre arranca en frío, así que cuenta lo que cuesta la *primera* vez. Por eso:

- No se usan el SDK de MCP ni `zod`.
- Los movimientos del mes se leen sin convertirlos.

Una petición con datos gasta de 9 a 12 ms: en el límite. Cloudflare tolera excesos esporádicos y solo corta si son constantes. Si cortara un registro, repetirlo es seguro: no cuenta doble. Analizar los gastos, hasta un año, llega a unos 77 ms; pasa porque es esporádico. Si se cortara, Claude tiene la instrucción de pedirlo por tramos. **Mide siempre en Cloudflare**: los tiempos en Node no se parecen.
