---
status: implementada
priority: 1
---

# Búsqueda del historial rápida y con autocompletado propio

El [buscador del historial](buscador-historial.md) se siente muy lento al teclear, y el `<datalist>` que se eligió como autocompletado resultó mala idea.

## Problema que resuelve

- **Lentitud:** cada tecla congela la app. Con miles de movimientos, una sola letra coincide con casi todo y se pintaban todas las coincidencias.
- **Autocompletado:** el `<datalist>` nativo solo recibía los 10 textos más recientes (ver [limite-autocomplete-busqueda-historial](limite-autocomplete-busqueda-historial.md)), así que lo viejo nunca se sugería; no ignora acentos, no se puede ordenar ni estilizar, y cada navegador lo pinta distinto.

## Qué se hizo

- La lista se pinta de 50 en 50, cargando más al desplazarse (o con "Mostrar más"). La búsqueda sigue revisando todo el historial.
- El input nunca espera a la lista.
- Autocompletado propio: busca en todas las tiendas, descripciones y planes usados, sin importar acentos, y se maneja con el dedo o con el teclado.

Plan: [agents/plans/busqueda-historial-rapida.md](../agents/plans/busqueda-historial-rapida.md).
