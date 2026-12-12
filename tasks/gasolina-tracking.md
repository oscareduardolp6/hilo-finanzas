---
status: pendiente
priority: 15
---

# Módulo de gasolina: rendimiento y dónde he cargado

Una pestaña nueva que, a partir de los gastos de la categoría de gasolina, muestre cuánto rinde el coche, en dónde se ha cargado y con qué gasolina ha rendido mejor. Por ahora es solo una idea, de prioridad baja.

## Problema que resuelve

Hoy una carga de gasolina se registra como un `expense` normal: monto, comercio, categoría y fecha (más `brand`, si se llena). Con eso no hay forma de saber cuántos kilómetros por litro está rindiendo el coche, si el rendimiento se está degradando, ni si conviene más una estación, una marca o un tipo de gasolina que otro.

## Idea a alto nivel

### Capturar datos extra por carga

Cuando el gasto es de gasolina:

- **Monto** — ya existe, es la cantidad pagada.
- **Litros** cargados (de aquí y del monto sale el precio por litro).
- **Kilometraje** del coche (odómetro) al momento de la carga.
- **Nivel del tanque** antes de cargar (p. ej. reserva, 1/4, 1/2, o un porcentaje).
- **Estación** — en dónde se cargó.
- **Marca** — Pemex, Gulf, etc.
- **Tipo** — Magna, Premium (y Diésel, por si acaso).

### Pestaña de gasolina

- En dónde he cargado: historial de cargas por estación.
- En dónde me ha rendido mejor: comparación de km/L por estación, marca y tipo.
- Rendimiento a lo largo del tiempo y precio por litro.

El rendimiento no se guarda, se deriva de cargas consecutivas, igual que los saldos de cuenta.

### Abrir el formulario por query params

Para armar un atajo propio en el teléfono, el formulario de carga debe poder abrirse directo desde la URL, con los campos que vengan ya llenos. Algo como `?nuevo=gasolina&monto=800&litros=33.5&km=45210&marca=Pemex&tipo=Magna`.

- Solo abre y prellena: **no guarda nada** hasta que el usuario revisa y guarda (como el escaneo de tickets).
- Debe esperar a que se resuelva la sesión y se hidraten los datos.
- Después de abrir el formulario, limpiar la URL para que recargar no lo vuelva a abrir.
- Hoy la app no lee nada de la URL; esta sería la primera entrada de ese tipo y podría servir después para otros gastos (ver [acceso-rapido-android.md](acceso-rapido-android.md)).

## Cosas a cuidar

- **Las cargas ya registradas** en la categoría de gasolina no tienen litros ni kilometraje: sirven para ver gasto y comercio, pero no para calcular rendimiento, salvo que se completen a mano.
- **A qué carga se atribuye el rendimiento:** los km recorridos entre la carga A y la B se hicieron con la gasolina de A, así que el resultado es de la estación, marca y tipo de A (aproximado, porque se mezcla con lo que quedaba en el tanque).
- **Cargas parciales:** si no siempre se llena el tanque, para estimar lo consumido entre dos cargas hacen falta el nivel antes de cargar y la capacidad del tanque: `litros de A + (nivel antes de A − nivel antes de B) × capacidad`.
- **Pago dividido** (p. ej. vales + TDC): una carga queda como varios movimientos; los datos de gasolina son de la carga completa y el monto es la suma del grupo.
- Los campos nuevos deben ser opcionales (los datos ya guardados no los tienen) y visibles solo al abrir/editar el movimiento, no en la fila compacta de Historial.

## Dudas abiertas

- ¿Cómo se activa el caso especial? ¿La categoría de gasolina que ya se usa (elegida en Ajustes, no por nombre fijo), o un toggle manual en la hoja?
- ¿Se reutilizan `store` (estación) y `brand` (marca), o todo va en un campo nuevo tipo `fuel`?
- ¿Basta el nombre de la estación, o se quiere ubicación y mapa?
- ¿Nivel del tanque como fracción fija o slider de porcentaje?
- Si hay varios coches, habría que asociar la carga a un coche (campo nuevo).
- ¿Qué parámetros acepta la URL, y cuáles usa el atajo? Los valores que van después de `?` llegan al servidor que aloja la página; si eso molesta, se pueden pasar después de `#`.
