# Hemiciclo

**Quién votó qué en la Cámara de Diputadas y Diputados de Chile.**

Hemiciclo es una web estática que muestra, con los datos abiertos oficiales de la Cámara, cómo votó cada diputada y diputado, a cuántas sesiones asistió y cuánto gana. No edita ni interpreta los datos: los presenta y explica cómo se calcula cada número.

Los datos publicados cubren desde el **11 de marzo de 2026** (inicio del periodo legislativo actual): 155 diputados, 18 partidos, 1.590 votaciones de Sala, 105 sesiones y 130 proyectos de ley.

## Qué incluye

- **Inicio**: las votaciones más recientes, agrupadas día a día.
- **Votaciones**: todas las votaciones de Sala, con filtros y calendario. Cada una muestra el resultado, el desglose por partido, el voto de cada diputado dibujado en un hemiciclo y las otras votaciones del mismo proyecto.
- **Diputados**: una ficha por persona con su partido, cómo votó, qué porcentaje de las veces votó igual que la mayoría de su partido, sus inasistencias a Sala (una por una, con su justificación oficial) y los proyectos que firmó.
- **Sueldos**: la dieta parlamentaria y qué se recibe aparte.
- **Los datos**: de dónde sale cada cosa, cómo se calcula y qué falta.

Al abrir la página se consulta además a la Cámara en vivo para sumar las votaciones nuevas, sin esperar a regenerar los datos.

## Fuentes

| Dato | Fuente |
|---|---|
| Diputados, partidos, votaciones, votos, sesiones, asistencia y proyectos de ley | [opendata.camara.cl](https://opendata.camara.cl) |
| Proyectos de resolución y de acuerdo (texto, autores, estado, respuestas) | Fichas públicas de [camara.cl](https://www.camara.cl/legislacion/resoluciones/proyectos_resolucion.aspx). No están en los datos abiertos, así que se importan aparte. |
| Dieta parlamentaria | Cifra de referencia fijada a mano en el código (≈ $8,2 millones brutos mensuales). La Cámara no la publica en sus datos abiertos; se debe contrastar con [camara.cl/transparencia](https://www.camara.cl/transparencia/transparencia.aspx). |

## Cómo se calcula

- **Asistencia**: sesiones de Sala a las que asistió, divididas por las sesiones en que aparece en la lista. Las faltas se separan en «con justificación oficial» y «sin justificación».
- **Votos emitidos**: votaciones en que votó a favor, en contra o se abstuvo, sobre el total. «No votó» incluye estar ausente o presente sin votar.
- **Vota con su partido**: veces que votó igual que la mayoría de su partido, cuando el partido tiene al menos 3 votos y una mayoría clara. Los independientes no tienen este número.

## Limitaciones

- Solo la **Cámara de Diputadas y Diputados**. El Senado no publica bien el voto de cada senador.
- Solo votaciones de **Sala**, no de comisiones.
- Sin sueldos ni asignaciones por persona, ni patrimonio e intereses (InfoProbidad).
- La asistencia oficial usa reglas propias (algunas justificaciones cuentan y otras no) y a veces aparecen valores raros. Por eso las faltas se muestran una por una y no como ranking.

## Desarrollo

La aplicación está en [`app/`](app/). Requiere Node.js 18 o superior (usa `fetch` nativo).

```bash
cd app
npm install

npx vite          # servidor de desarrollo
npm run build     # build estático en app/dist/
```

El resultado de `npm run build` es un sitio estático (usa rutas relativas, `base: './'`), que se puede servir desde cualquier hosting estático, como GitHub Pages.

### Actualizar los datos

```bash
cd app
npm run data      # descarga desde opendata.camara.cl y reescribe app/public/data/*.json
```

La descarga es incremental: lo ya bajado queda en `app/.cache/` (ignorado por git). El periodo se fija en `PERIODO_INICIO`, en `app/scripts/fetch-data.mjs`.

### Fichas de resoluciones y acuerdos

```bash
cd app
npm run fichas    # genera app/public/data/resoluciones.json
```

camara.cl bloquea las descargas automáticas, así que las páginas se abren primero en un navegador y se guardan como HTML en `app/.cache/camara/`. El script lee esas fichas y escribe el JSON. Los detalles del proceso están en el encabezado de `app/scripts/import-camara.mjs`.

## Estructura

```
app/
├── index.html
├── vite.config.js
├── public/
│   ├── favicon.svg
│   └── data/          # JSON generado (diputados, votaciones, votos, sesiones, proyectos, resoluciones, meta)
├── scripts/
│   ├── fetch-data.mjs     # descarga de opendata.camara.cl
│   └── import-camara.mjs  # importación de fichas desde camara.cl
└── src/
    ├── main.js        # rutas, vistas y cálculos
    ├── hemiciclo.js   # dibujo SVG del hemiciclo
    └── style.css
```

Sin framework: JavaScript, [Vite](https://vite.dev) y [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) (solo para la descarga de datos).

## Licencia

[MIT](LICENSE)