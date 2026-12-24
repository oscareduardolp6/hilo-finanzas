---
status: pendiente
priority: 1
---

# MCP para registrar movimientos narrándolos a Claude

Un servidor MCP remoto para decirle a Claude, **desde el celular**, algo como "gasté 250 en Oxxo con la Nu y le pasé 3 mil a la tarjeta", y que él registre los movimientos en Hilo.

**Depende de** [movimientos-por-mes-firestore.md](movimientos-por-mes-firestore.md). Antes de esa tarea no es seguro: la app reescribe todos los datos con cada cambio y borraría lo que registre el MCP.

## Problema que resuelve

Capturar varios movimientos seguidos exige llenar el formulario una y otra vez. Narrarlos es más rápido, y Claude ya resuelve la voz y la interpretación.

Se parece a [captura-por-voz.md](captura-por-voz.md) y [telegram-bot.md](telegram-bot.md), que hacen lo mismo dentro de la app o por Telegram. Al terminar esta, revisar si aún tienen sentido.

## Dónde corre

En **Cloudflare Workers**: una función con URL pública, sin servidor que mantener. El celular necesita un MCP remoto; uno local solo serviría en la PC. Se prefirió sobre Firebase Functions porque ya tiene una librería de OAuth para MCP y no exige el plan Blaze.

Es una **excepción a "sin servidor propio"** y hay que documentarla en `CLAUDE.md`. Es acotada: la app no depende del Worker, y si se cae solo se pierde la narración.

El conector se agrega a Claude una vez, desde la web o la app de escritorio; después se usa en iOS y Android.

## Herramientas

- `ver_catalogo`: cuentas, categorías y planes MSI, para que Claude use los que existen.
- `consultar_saldos`: saldos y avance de MSI, desde el read model.
- `registrar_gasto`, `registrar_ingreso` y `registrar_transferencia`: crean movimientos nuevos.

**No hay herramientas para editar ni borrar.** Se corrige en la app.

## Cómo se evita perder o ensuciar datos

**Claude nunca lee un mes para volver a guardarlo.** Solo manda los datos del movimiento nuevo. El código del Worker los valida y escribe únicamente ese registro (`updateMask` en la API REST, el equivalente a `mergeFields`), así que un contexto lleno no puede borrar nada anterior.

Lo que sí puede fallar es que Claude entienda mal o registre dos veces:

- El Worker **rechaza** cuentas, categorías o planes inexistentes, fechas inválidas y montos que no sean positivos.
- **Avisa de posibles duplicados**: misma fecha, cuenta y monto. Solo lo guarda si se confirma que es otro movimiento.
- **Un reintento no cuenta doble**: una transacción revisa si ese `id` ya existe antes de escribir el movimiento y mover el saldo.
- **Claude muestra lo que entendió y espera confirmación** antes de registrar. Esto depende del modelo, por eso las validaciones de arriba van en código.
- Cada movimiento lleva una **marca de origen**, un campo nuevo y opcional, para encontrarlo en la app.
- La fecha por defecto es hoy **en la hora de México**, no la del servidor.

El Worker reutiliza las reglas del dominio de la app (`to-transaction`, `efecto()`), sin copiarlas.

## Seguridad

- **Inicio de sesión con Google por OAuth**, y solo entra una cuenta autorizada. No basta con que la URL sea secreta.
- **La credencial de Firestore se salta `firestore.rules`.** El código debe limitarse a un solo `uid`, tomado de la configuración y nunca de lo que mande Claude. Se guarda como secreto del Worker, con los permisos mínimos.
- Nada de datos financieros ni credenciales en los logs o en el repositorio, que es público.
- Lo que Claude consulta pasa por Anthropic. Es la segunda excepción a "los datos no salen a terceros", después del escaneo de tickets.

## Orden sugerido

1. **Prueba corta, antes de construir nada más:** conectar Claude en el celular a un Worker, iniciar sesión con Google y leer un documento de Firestore. Aquí también se mide si alcanza el límite de CPU del plan gratuito.
2. Herramientas de consulta.
3. Herramientas de registro, probadas primero con datos de prueba.

## Fuera de alcance

- Analizar gastos: [mcp-analisis-gastos.md](mcp-analisis-gastos.md).
- Crear cuentas o categorías, desgloses y pagos divididos.
- Varios usuarios.
- Alexa: tiene más sentido en el proyecto de tareas y hábitos. Aun así, **la lógica va separada del MCP**, y el inicio de sesión y la estructura deben poder reutilizarse como plantilla en otros proyectos.

## Dudas abiertas

- ¿Cómo se le enseñan convenciones propias ("la tarjeta" es la cuenta X)? ¿Instrucciones en un proyecto de Claude, o guardadas en Hilo?
- ¿El Worker vive en este repositorio? Facilita compartir el dominio.
- ¿Cómo se ve en la app la marca de origen: un icono, un filtro o ambos?
