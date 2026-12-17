# Mi Bici Pronóstico

**¿Va a haber bici cuando llegue a la estación? ¿Y lugar para dejarla?**

La app oficial de [Mi Bici Tu Bici](https://www.mibicitubici.gob.ar), el sistema de bicicletas públicas de
Rosario, muestra cuántas bicis y anclajes hay _ahora_ en cada estación. Este proyecto busca predecir cómo van a
estar en los próximos minutos y horas, para no llegar a una estación vacía o llena.

**🗺️ Mapa en vivo: [julianmmz.github.io/mibici-pronostico](https://julianmmz.github.io/mibici-pronostico/)**

> Estado: **recolectando datos.** El mapa ya muestra el estado actual y el "día típico" de cada estación, que
> mejora a medida que se junta historial. El pronóstico a 15–60 minutos necesita algunas semanas de datos.

## Cómo funciona

```
Feed GBFS oficial ──> recolector (Actions, cada 5 min) ──> data/status/*.csv ──> perfiles y evaluación (cada hora)
                                                            data/state.json          data/derived/*.json
                                                                   │                          │
                                     mapa web (GitHub Pages) <─────┴── raw.githubusercontent ─┘
```

- **Fuente:** el feed público [GBFS](https://gbfs.org) del sistema
  (`https://www.mibicitubici.gob.ar/opendata/gbfs.json`), que se actualiza cada minuto y no requiere
  registro. No envía cabeceras CORS, así que un navegador no puede leerlo directo: por eso guardamos los
  datos nosotros.
- **Sin servidor:** el recolector corre en GitHub Actions y commitea los datos al repo (el patrón
  _git scraping_). El historial completo queda versionado y es público. Como el cron de GitHub es poco puntual, un servicio
  externo dispara el workflow cada 5 minutos ([cómo está armado](docs/disparo-externo.md)).
- **Día típico:** cada hora se recalcula, por estación y tipo de día (hábil, sábado, domingo), el promedio de
  bicis y anclajes en franjas de 30 minutos y qué tan seguido queda vacía o llena. Los feriados nacionales
  (incluidos trasladables y puentes) cuentan como domingo; la lista sale de
  [ArgentinaDatos](https://github.com/enzonotario/esjs-argentina-datos-api) y se actualiza cada día.
  Perfiles, evaluación, clima y feriados se recalculan en la misma corrida de la recolección
  (`mibici.derive`), porque el cron de GitHub Actions no es confiable.
- **Clima:** temperatura, sensación térmica, lluvia, viento y humedad de Rosario por hora, de
  [Open-Meteo](https://open-meteo.com) (sin clave). Se guarda el historial y el pronóstico de las
  próximas horas, para que el modelo pueda usar la lluvia y el calor.
- **Mapa:** una web estática (Vite + TypeScript + [MapLibre](https://maplibre.org), mapa base de
  [OpenFreeMap](https://openfreemap.org)) que lee los archivos del repo directo desde
  `raw.githubusercontent.com`, que sí permite CORS. No hay backend.

## El mapa

- Modo **"Quiero retirar"** (bicis disponibles) o **"Quiero dejar"** (anclajes libres): el color y el número
  de cada estación cambian según lo que necesitás.
- Al tocar una estación: estado actual, gráfico del día típico con la hora actual marcada, una franja con
  qué tan seguido se queda sin bicis (o sin lugar) y los horarios de riesgo. El gráfico tiene tooltip y vista
  de tabla.
- **Cerca mío:** las 3 estaciones más cercanas que tienen lo que buscás.
- **Planear viaje:** marcás de dónde salís (tu ubicación, una dirección o lugar, o un toque en el mapa) y
  adónde vas, y te recomienda
  en qué estación retirar y en cuál dejarla, con una chance alta/media/baja y dos alternativas. Para la
  entrega calcula a qué hora llegarías (caminata + bici) y estima los anclajes libres *a esa hora*: el
  estado actual más cómo suele cambiar esa estación en ese rato, y qué tan seguido suele estar llena. Entre
  una estación cerca con poca chance y otra un poco más lejos con lugar seguro, prefiere caminar. Los
  puntos A y B se pueden arrastrar y el viaje queda en la URL (`?desde=lat,lon&hasta=lat,lon`).
  El recorrido se dibuja por calles (a pie en puntos, en bici en línea llena) y los tiempos del resumen salen
  de ahí. Direcciones con [Nominatim](https://nominatim.org) (se busca al enviar, como pide su política de
  uso) y recorridos con los perfiles de bici y peatón de [FOSSGIS](https://routing.openstreetmap.de), ambos
  sobre datos de OpenStreetMap. Si el servidor de recorridos falla, se dibuja la línea recta con el tiempo
  estimado. El tiempo en bici es la distancia del recorrido a 15 km/h: comparado con Google Maps en 10
  viajes, el servidor de recorridos daba tiempos más largos (~13 km/h) y Google más cortos (~17 km/h).
  Nominatim encuentra bien lugares ("Monumento a la Bandera") y direcciones cargadas en OSM; muchas
  alturas de Rosario no lo están, y las esquinas ("Oroño y Rioja") no las encuentra.
- **Cómo se mueve Rosario** (`analisis.html`, botón "📊" de la barra): una página aparte, tipo informe,
  separada del mapa de uso diario. Bicis en la calle ahora (≈ flota − bicis en estaciones), préstamos por
  día, un día típico con el pico marcado (hábil, sábado o domingo), un mapa de qué estaciones se vacían
  (rojo) o se llenan (azul) a la hora que elijas, con el tamaño según cuánto se mueven, las que más
  prestan y reciben, el camión de reposición, dónde faltan ciclovías y qué tan bien acierta "Bici al
  rescate". El feed no publica viajes: se estima comparando el estado de cada estación entre fotos
  seguidas, sin contar las reposiciones con camión. Es un mínimo, y "en la calle" incluye las bicis en el
  taller. Los mapas del informe no capturan la rueda del mouse (zoom con Ctrl + rueda o dos dedos).
- El estado se refleja en la URL (`?modo=dejar&estacion=12`) para compartir un link directo.
- Los estados no dependen solo del color: cada estación lleva su número y cada estado su etiqueta.
- **Clima:** temperatura y estado del tiempo en la barra de arriba, con aviso si se viene lluvia en las
  próximas 6 horas ("🌧️ Lluvia desde las 22 h").
- **Ciclovías:** la red de Rosario (ciclovías separadas, carriles pintados y sendas compartidas) dibujada
  sobre el mapa, con un botón en la leyenda para mostrarlas u ocultarlas (queda guardado). Sale de
  OpenStreetMap, porque el portal de datos abiertos de la Municipalidad no acepta
  conexiones desde fuera del país, donde corre GitHub Actions. Se actualiza una vez por semana.
- **Recorridos por ciclovía cuando vale la pena:** el planificador compara el recorrido más rápido con las
  alternativas del servidor de recorridos y con caminos forzados a pasar por la ciclovía más cercana, mide
  cuánto de cada uno va por ciclovía y elige el que minimiza *minutos − 2 × km por ciclovía*, sin pasarse
  de un 25 % más de tiempo que el más rápido. O sea: acepta pedalear 2 minutos más por cada km extra de
  ciclovía. El panel dice cuánto va por ciclovía y, si eligió un rodeo, cuánto más tarda.
- **Modo oscuro:** sigue la configuración del sistema y se puede forzar con el botón 🌙/☀️ (queda guardado).

## Pronóstico

El objetivo es predecir cuántas bicis y anclajes libres va a tener cada estación dentro de 15, 30 y 60
minutos. Antes de cualquier modelo hay métodos de referencia contra los que medirlo:

| Método               | Qué dice                                                                    |
| -------------------- | --------------------------------------------------------------------------- |
| **Persistencia**     | Dentro de un rato va a estar igual que ahora.                               |
| **Día típico**       | Va a haber lo que suele haber a esa hora ese tipo de día (feriado = domingo). |
| **Tendencia típica** | Lo de ahora más lo que suele cambiar entre esta hora y esa.                 |

La evaluación (`mibici.evaluate`) es **temporal**: cada método aprende solo con el pasado y se mide sobre
los últimos 7 días, que nunca vio. Por cada horizonte informa, para bicis y para anclajes, el error medio
(MAE y RMSE), el acierto en "¿va a haber al menos una?" y qué proporción de las veces que la estación quedó
vacía el pronóstico lo anticipó. Los momentos con huecos en los datos o con la estación fuera de servicio
no se evalúan. El resultado se publica en `data/derived/evaluation.json` y se recalcula cada hora.

### El modelo

Un **gradient boosting** ([LightGBM](https://lightgbm.readthedocs.io)) que predice cuántas bicis más o menos
va a tener la estación. Usa las bicis y anclajes de ahora, cuánto cambió en los últimos 15 y 30 minutos,
la hora, el tipo de día y el día típico de la estación ahora y a la hora pronosticada. Los anclajes libres
salen de lo que la estación tiene en uso menos las bicis previstas.

- **Entrenamiento** (`mibici.train`, una vez por día a las 4 de la mañana): se evalúa con el mismo corte
  temporal que los métodos de referencia y después se entrena con todo el historial. Al entrenar, el día
  típico de cada día sale de los *otros* días; si no, con pocos días el promedio casi es la respuesta y el
  modelo aprende a copiarlo (en la primera prueba eso lo dejaba 4 veces peor que la persistencia).
- **Pronóstico** (`mibici.model`, en cada observación): los árboles se guardan en
  `data/derived/model.json` y se recorren en Python puro, así que la recolección sigue sin dependencias.
  Al exportarlos se verifica que den lo mismo que LightGBM. Sale en `data/derived/forecast.json`, junto con
  los horizontes donde el modelo le ganó a la persistencia: la web solo lo va a mostrar donde sirve.

Primer resultado, con 2 días de entrenamiento y 1 de prueba: el modelo empata con la persistencia (error
medio en bicis de 0,59 contra 0,50 a 15 minutos y de 1,31 contra 1,29 a 60), y la persistencia sigue siendo
la mejor para anticipar estaciones vacías. Es lo esperable con tan pocos días; la evaluación se repite
cada día con más historial.

### Dónde faltan ciclovías

No hay datos públicos de viajes, así que `mibici.corredores` los estima para señalar calles candidatas a
tener ciclovía:

1. **Viajes entre estaciones** con un modelo de gravedad: lo que presta cada estación por día se reparte
   entre las demás según cuánto reciben y cuán lejos están (más cerca, más viajes; distancia típica de
   2 km, y se prueba con 1,2 y 3 km para ver si el resultado se sostiene).
2. **Recorrido** de cada viaje por el camino más corto en bici sobre las calles de OpenStreetMap
   (`data/calles.json`), respetando las manos y con las cuadras con ciclovía un 20 % "más cortas". Una
   ciclovía dibujada aparte (cantero central, vereda) cubre la calle de al lado.
3. **Corredores**: las cuadras seguidas de una misma calle sin ciclovía por donde pasan más viajes,
   ordenadas por kilómetros por día. Las dos manos de un bulevar cuentan como un corredor.

Con la primera semana de datos: ~2.700 viajes por día y dos tercios de los kilómetros ya irían por
ciclovía. Encabezan Bulevar Oroño al norte de Pellegrini (sin ciclovía cargada en OpenStreetMap), Córdoba
entre Avellaneda y Paraguay y la Avenida Belgrano. Es una estimación del camino más corto, no un conteo.

### Bici al rescate

Como Bike Angels de Citi Bike: en el mapa, un anillo magenta marca dónde ayudás según lo que quieras
hacer. Si querés retirar, las estaciones que se están llenando; si querés dejar, las que se están por
quedar sin bicis. Un aviso flotante dice cuántas hay y te lleva de una a otra, y el panel de cada estación
explica qué hacer. La regla es simple: las bicis de ahora más lo que la estación
suele ganar o perder en la próxima hora. `mibici.rescate` mide cada día qué tan seguido acierta dejando
afuera un día por vez: con los primeros dos días hábiles, cuando avisa que una estación se vacía acierta
el 32 % de las veces y anticipa un tercio de los casos, contra 1,7 % al azar.

### Reposiciones con camión

El feed no dice nada del camión que reparte bicis, pero se nota: una estación que gana o pierde 6 o más
de golpe. `mibici.camion` lo detecta, descarta los saltos que se deshacen a los pocos minutos (errores del
feed, que resultaron ser casi 4 de cada 10) y busca horarios que se repitan. En los primeros días: ~12
reposiciones por día que mueven ~84 bicis, sobre todo a las 7, 9, 16 y de 19 a 21; el único horario fijo
hasta ahora es Paseo Pellegrini, que recibe ~7 bicis entre las 19 y las 20:45 los días hábiles. Se ve en
"Cómo se mueve Rosario" y en el panel de cada estación ("Último paso: hoy a las 19:01 dejó 7").

## Datos

| Archivo                            | Contenido                                                             |
| ---------------------------------- | --------------------------------------------------------------------- |
| `data/stations.csv`                | Estaciones: id, nombre, ubicación, dirección y capacidad.             |
| `data/status/AAAA/MM/AAAA-MM-DD.csv` | Estado de las estaciones por día (hora de Argentina).               |
| `data/state.json`                  | Último estado conocido, para detectar cambios.                        |
| `data/derived/profiles.json`       | Día típico por estación (lo genera `mibici.profiles`).                |
| `data/derived/activity.json`       | Actividad de los últimos 7 días: préstamos y devoluciones por estación, bicis en la calle por franja (lo genera `mibici.activity`). |
| `data/derived/camion.json`        | Reposiciones con camión: por día, por hora y horarios por estación (lo genera `mibici.camion`). |
| `data/derived/rescate.json`       | Qué tan seguido aciertan los avisos de "Bici al rescate" (lo genera `mibici.rescate`). |
| `data/derived/corredores.json`     | Corredores sin ciclovía con más viajes estimados (lo genera `mibici.corredores`). |
| `data/calles.json`                 | Calles ciclables de OpenStreetMap como grafo (lo genera `mibici.calles`). |
| `data/derived/model.json`          | Modelo (árboles) y su evaluación contra los métodos de referencia (lo genera `mibici.train`). |
| `data/derived/forecast.json`       | Pronóstico de cada estación a 15, 30 y 60 minutos (lo genera `mibici.model`). |
| `data/derived/evaluation.json`     | Evaluación de los métodos de pronóstico (lo genera `mibici.evaluate`). |
| `data/feriados.csv`                | Feriados nacionales: fecha, tipo y nombre (lo genera `mibici.feriados`). |
| `data/ciclovias.geojson`           | Ciclovías de Rosario de OpenStreetMap (lo genera `mibici.ciclovias`). |
| `data/clima/AAAA-MM.csv`           | Clima de Rosario por hora (UTC), de Open-Meteo (lo genera `mibici.clima`). |
| `data/derived/clima_pronostico.json` | Pronóstico del clima para las próximas horas.                       |

Columnas de los archivos diarios: `observed_at` (UTC), `station_id`, `bikes`, `docks`, `bikes_disabled`,
`docks_disabled`, `renting`, `returning`.

Para que el repo no crezca de más, **la primera fila de cada día guarda todas las estaciones y después solo
las que cambiaron**. `mibici.history.expand_day()` reconstruye el estado completo en cada momento.

## Desarrollo

Requiere Python 3.12+ y [uv](https://docs.astral.sh/uv/).

```bash
uv sync
uv run python -m mibici.collect    # toma una observación y la guarda en data/
uv run python -m mibici.profiles   # recalcula data/derived/profiles.json
uv run python -m mibici.feriados   # actualiza data/feriados.csv (año actual y siguiente)
uv run python -m mibici.evaluate   # evalúa los métodos de pronóstico e imprime la tabla
uv run python -m mibici.clima      # clima reciente y pronóstico (--desde/--hasta para completar historial)
uv run python -m mibici.ciclovias  # ciclovías de OpenStreetMap
uv run python -m mibici.activity   # actividad estimada de los últimos 7 días
uv run python -m mibici.camion     # reposiciones con camión y sus horarios
uv run python -m mibici.rescate    # evalúa los avisos de "Bici al rescate"
uv run python -m mibici.corredores # dónde faltan ciclovías (necesita calles.json y activity.json)
uv run --group modelo python -m mibici.train  # entrena y evalúa el modelo (necesita LightGBM)
uv run python -m mibici.model      # pronóstico desde la última observación
uv run pytest                      # tests
uv run ruff check . && uv run ruff format --check .
```

La web requiere Node 22+:

```bash
cd web
npm install
npm run dev      # en desarrollo lee ../data (o MIBICI_DATA_DIR); en producción, raw.githubusercontent.com
npm test
npm run build
```

## Próximos pasos

- [x] Recolector del feed GBFS con historial compacto.
- [ ] Análisis exploratorio: patrones por estación, hora y día; estaciones que se vacían o se llenan.
- [x] Evaluación temporal del pronóstico con métodos de referencia (persistencia, día típico, tendencia).
- [x] Modelo de pronóstico (bicis y anclajes a 15, 30 y 60 minutos), reentrenado cada día.
- [ ] Que el modelo les gane a las referencias (hace falta más historial).
- [x] Mapa web con el estado actual y el "día típico" de cada estación.
- [x] Modo oscuro.
- [x] Planificador de viaje: dónde retirar y dónde dejar según origen y destino.
- [x] Búsqueda por dirección y recorrido por calles en el planificador.
- [x] Ciclovías en el mapa y recorridos que las prefieren cuando vale la pena.
- [x] Análisis de dónde faltan ciclovías (viajes estimados).
- [x] Corredores sin ciclovía en un mapa (página "Cómo se mueve Rosario").
- [x] Bici al rescate: dónde devolver o retirar para equilibrar el sistema.
- [x] Reposiciones con camión: cuándo pasa y si tiene horario fijo.
- [ ] Bici al rescate en el planificador de viaje.
- [ ] Pronóstico en el mapa.
- [ ] Alertas: "avisame si mi estación se está quedando sin bicis".

## Aviso

Proyecto independiente, sin relación con la Municipalidad de Rosario ni con el operador del sistema. Usa
únicamente el feed de datos abiertos que el sistema publica. Datos del clima por
[Open-Meteo.com](https://open-meteo.com) (CC BY 4.0); feriados de
[ArgentinaDatos](https://github.com/enzonotario/esjs-argentina-datos-api).
