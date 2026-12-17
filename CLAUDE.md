# Mi Bici Pronóstico: contexto del proyecto

Proyecto personal de portfolio de Julián (trabaja en sistemas, vive en Rosario). Responder en español
rioplatense. El repo va a ser público: código, commits y README prolijos.

## Adónde queremos llegar

Predecir, para cada estación de Mi Bici Tu Bici (bicis públicas de Rosario), **cuántas bicis y anclajes libres
va a haber en los próximos 15, 30 y 60 minutos**, y mostrarlo en un mapa web con alertas ("avisame si mi
estación se está quedando sin bicis").

Por qué: la app oficial y la web solo muestran el estado actual; la app no oficial ROSicleta muestra
estaciones y ciclovías. No encontramos nada que pronostique ni que avise. Afuera existen trabajos así (Citi
Bike en Nueva York, sistemas en Italia). El uso creció mucho desde que el sistema es gratuito (+65% en 90 días
según La Capital; la web oficial muestra 100 estaciones, 846 bicis y 2,3 M de viajes en diciembre de 2026).

Valor para el portfolio: ingeniería de datos (recolección y almacenamiento propio), aprendizaje automático
evaluado en serio, y un mapa web. Como negocio es flojo (el cliente posible sería la Municipalidad o el
operador, Bike to Bike).

## Fuente de datos

- Feed GBFS v1 oficial: `https://www.mibicitubici.gob.ar/opendata/gbfs.json` (listado en MobilityData y
  pybikes). Feeds: `station_status`, `station_information`, `system_information` (operador "Bike to Bike",
  zona horaria America/Argentina/Buenos_Aires) y `free_bike_status` (vacío). `ttl` 60 s.
- El índice publica URLs `http://`; usamos `https://`. **No envía CORS**: el navegador no puede leerlo
  directo, por eso guardamos los datos y la web va a leer nuestros archivos.
- ~103 estaciones en `station_information`, ~105 en `station_status` (hay ids sin info). Capacidad típica
  20–28 anclajes.
- El portal datos.rosario.gob.ar tendría viajes históricos (2019–2021 analizados en
  github.com/fdirg/Proyecto_MiBiciTuBici_Dataset), pero corta conexiones desde fuera de Argentina; probar
  desde la compu de Julián. El repo MaxHalford/bike-sharing-history tiene snapshots de Rosario.
- Clima para el modelo: Open-Meteo (sin clave), `api.open-meteo.com` y `archive-api.open-meteo.com`.

## Arquitectura actual (v0.3: recolección, mapa y evaluación de referencia)

- Python 3.12+, `uv`, `ruff`, `pytest`. El recolector usa **solo la biblioteca estándar** para que el
  workflow sea rápido (no instala nada).
- `src/mibici/gbfs.py`: descarga y parseo del feed.
- `src/mibici/store.py`: guarda en `data/status/AAAA/MM/AAAA-MM-DD.csv` (día en hora argentina). La primera
  observación del día guarda todas las estaciones; después solo las que cambiaron. `data/state.json` tiene
  el último estado; `data/stations.csv` las estaciones.
- `src/mibici/history.py`: `expand_day()` reconstruye el estado completo en cada momento.
- `.github/workflows/collect.yml`: cada 5 min (GitHub puede demorarlo), commitea los datos. **Solo corre si
  el repo es público** (en privados los minutos de Actions no alcanzan: ~8.600 ejecuciones por mes).
  Como el cron de GitHub es poco puntual, cron-job.org lo dispara cada 5 min por la API
  (`workflow_dispatch`, token fine-grained solo con Actions: write); pasos en `docs/disparo-externo.md`. El
  cron de GitHub queda de respaldo. Cambiar `collect.yml` reinicia el registro del cron en GitHub.
- `src/mibici/feriados.py`: baja los feriados nacionales de ArgentinaDatos (dataset abierto en GitHub,
  `raw.githubusercontent.com`) a `data/feriados.csv` (fecha, tipo inamovible/trasladable/puente, nombre).
  Se actualiza una vez por día desde `mibici.derive`. Decisión: todo día no laborable, puentes
  incluidos, cuenta como domingo; revisar con datos si los puentes se parecen más a un día hábil. Los
  feriados municipales de Rosario (7/10) no están.
- `src/mibici/profiles.py`: "día típico" por estación y tipo de día (habil/sabado/domingo, feriado =
  domingo) en franjas de 30 min: bicis y anclajes promedio, y proporción del tiempo vacía (con alquiler
  habilitado) o llena. Salida: `data/derived/profiles.json`.
- `src/mibici/forecast.py`: `Snapshots` (fotos de todas las estaciones; `at()` solo responde si hay una
  foto exacta o una anterior reciente, de 10 min o menos, y una posterior, así que no inventa estados en
  huecos ni al final), interfaz `Forecaster` (fit/predict) y métodos de referencia: persistencia, día
  típico, tendencia típica. El modelo futuro tiene que cumplir la misma interfaz.
- `src/mibici/evaluate.py`: validación temporal (prueba = últimos 7 días completos cortando a medianoche
  ART; con poco historial, último 25 %), horizontes 15/30/60, MAE, RMSE, acierto "≥1" y vacías anticipadas
  (recall/precision de "ninguna", pronóstico < 0,5). Solo estaciones activas en los dos momentos. Salida
  `data/derived/evaluation.json`. Con 30 días tarda ~4 s.
- `src/mibici/clima.py`: clima por hora de Open-Meteo (temperatura, sensación térmica, precipitación,
  weather_code WMO, viento, humedad) en un punto del microcentro. Historial en `data/clima/AAAA-MM.csv`
  (UTC; cada hora se traen los últimos 3 días de la API de pronóstico y se pisan, porque se corrigen) y
  pronóstico de las próximas horas en `data/derived/clima_pronostico.json`. `--desde/--hasta` completa
  fechas viejas con la API de archivo (tiene días de demora). **Desde este entorno de Claude Open-Meteo
  responde "límite diario superado"** (IP compartida): probar en Actions. Atribución CC BY 4.0 en el README.
  Para el modelo: a 15–60 min el clima actual ya se conoce, usar el historial en el momento del pronóstico.
- `src/mibici/ciclovias.py`: ciclovías de OpenStreetMap con Overpass (`overpass-api.de`, rectángulo de
  Rosario) a `data/ciclovias.geojson` (~1.300 tramos, ~220 km, ~200 KB; solo la propiedad `tipo` y líneas
  simplificadas con Douglas-Peucker a 2 m): `ciclovia` (cycleway o track), `carril` (lane) o `senda`
  (bicycle=designated en camino peatonal). El portal de la Municipalidad corta conexiones desde fuera de
  Argentina, por eso OSM. Desde `derive`, si el archivo tiene más de 7 días; si Overpass responde vacío no
  pisa. **Desde este entorno de Claude Overpass corta la conexión**: probar en Actions (derive.yml). BRouter
  (perfil "safety") responde 403 a clientes externos: descartado.
- `src/mibici/calles.py`: red de calles ciclables de OSM (Overpass, rectángulo de las estaciones + ~1,5 km)
  como grafo compacto en `data/calles.json` (esquinas, cuadras con metros, sentido para bici, tipo de
  ciclovía reutilizando `ciclovias.kind`, nombre y puntos intermedios). Desde `derive` una vez por mes
  (~15.000 esquinas, ~25.000 cuadras, 1,3 MB).
- `src/mibici/corredores.py`: "dónde faltan ciclovías". Modelo de gravedad con préstamos/devoluciones de
  `activity.json` (L = 2 km; se prueba 1,2 y 3 km y `robust` dice si el corredor sigue arriba), Dijkstra
  por origen sobre `calles.json` (manos únicas, ciclovía cuesta 0,8 del largo), flujo por cuadra y
  corredores = componentes de cuadras de la misma calle sin ciclovía con ≥5 % del flujo máximo y ≥300 m,
  ordenados por km/día. `Graph.lane` cuenta como ciclovía una paralela dibujada aparte a ≤30 m y ±25°
  (en OSM las de bulevar son otra línea); las dos manos de un bulevar (esquinas a ≤60 m) son un corredor.
  ~5 s; desde `derive` una vez por día. Salida `data/derived/corredores.json` (~20 KB, top 15 con
  geometría). Primer resultado: ~2.700 viajes/día, 67 % de los km por ciclovía; arriba Oroño al norte de
  Pellegrini (en OSM la bicisenda llega solo hasta Pellegrini: confirmar con Julián), Córdoba, Belgrano.
- `src/mibici/rescate.py`: "Bici al rescate" (como Bike Angels de Citi Bike). Regla: bicis de ahora +
  `net` de `activity.json` de la próxima hora en pasos de 5 min; si baja de 0,5 antes de 60 min "se
  vacía" (devolvé acá), si pasa de total − 0,5 "se llena" (retirá de acá); ya vacía/llena sin recuperarse
  = 0 min. `evaluate` deja un día afuera por vez (net con los otros días, solo si hay de su tipo), momentos
  cada 10 min de 7 a 22 h ART, estaciones no vacías ni llenas; acierto = llega a 0 en la hora. Primer
  resultado (2 días hábiles): "se vacía" acierta 32 % y anticipa 36 % (al azar 1,7 %); "se llena" 31 % y
  22 % (al azar 0,8 %). Probados antes: "bicis ≤ 2" (20 %/53–69 %) y combinaciones; no tunear con 2 días.
  `data/derived/rescate.json`, desde `derive` una vez por día (~0,7 s). La web repite la regla en
  `web/src/rescue.ts` con el estado en vivo (mismos casos de prueba en los dos lados).
- `src/mibici/camion.py`: reposiciones con camión (probables). Salto de ≥6 bicis (`REBALANCE`) entre fotos
  seguidas ≤10 min. **Ruido del feed**: muchas veces una estación "pierde" 7 y a los 5 min las "recupera",
  con el total de anclajes igual (Castagnino, Monumento, Oroño y Seguí); un salto que se deshace en ≤30 min
  con otro al revés de tamaño parecido (≥ el primero − 1) se descarta entero (30 de 81 en los primeros
  días). Regularidad por estación, sentido y tipo de día (hábil / finde): ventana de 90 min (bordes
  incluidos) con más días distintos; "regular" si ≥3 días y ≥60 % de los días observados (≥12 h de fotos),
  "a veces" si 2 días. Primer resultado (3 hábiles + 1 finde): ~12 reposiciones y ~84 bicis por día, más a
  las 7, 9, 16 y 19–21 h; único fijo: Paseo Pellegrini recibe ~7 entre 19:00 y 20:45 los hábiles (3 de 3),
  y a veces ~6 a las 7. Lee 28 días; `data/derived/camion.json` (con `recent` de 2 días por estación) desde
  `derive` cada 3 h.
- `src/mibici/activity.py`: actividad estimada (el feed no tiene viajes ni ids de bicis). Entre fotos
  seguidas (≤10 min) el cambio de bicis por estación (habilitadas + fuera de servicio, así una bici que se
  rompe no cuenta como préstamo) da préstamos y devoluciones; un cambio de 6 o más es reposición con camión
  y no cuenta. Es un piso (préstamo y devolución entre dos fotos se cancelan). Últimos 7 días (lee solo los
  últimos 8 archivos), promedios por tiempo observado. Flota = máximo de bicis en estaciones de la
  ventana; en la calle = flota − estacionadas (incluye taller y camión). Salida
  `data/derived/activity.json`: por estación préstamos/devoluciones por día, y por tipo de día y franja de
  30 min préstamos y bicis en la calle. Con 3 días: flota 839, ~2.700 préstamos por día, pico de ~160 en
  la calle (hábil, 19:30). Se genera en `derive` después de los perfiles.
- `src/mibici/model.py` (solo biblioteca estándar) y `src/mibici/train.py` (grupo de dependencias `modelo`:
  lightgbm 4.7, numpy). Gradient boosting que predice el cambio de bicis a 15/30/60 min (un solo modelo,
  horizonte como variable; objetivo l1 porque casi siempre el cambio es 0 y la métrica principal es MAE).
  Variables en `FEATURES` (bicis, anclajes, proporción, cambio 15/30 min, minuto, tipo de día, típico ahora,
  después, su diferencia y lo que falta). **El día típico de entrenamiento es sin el propio día**
  (`typical_by_day`): con él incluido el modelo copiaba el promedio y daba MAE 2,3 contra 0,5 de la
  persistencia. Al pronosticar, el típico sale de `profiles.json`. `train.run`: evalúa con el corte de
  `evaluate` (modelo en lote con LightGBM, `BatchedModel`) y entrena el final con todo; exporta los árboles
  aplanados (umbrales sin redondear: redondeados a 6 cifras cambiaban ramas) y verifica contra LightGBM
  (`check_export`, error > 0,01 aborta). `model.json` (~140 KB) trae árboles, importancia y evaluación.
  `write_forecast` corre en cada `derive` (lee los 2 últimos CSV y los perfiles; ~0,3 s) y escribe
  `forecast.json` con `useful` por horizonte (MAE del modelo < persistencia). `Forecaster.predict` recibe
  `history` opcional (solo se consultan momentos ≤ now). Reentrenamiento: paso en `collect.yml` si
  `python -m mibici.model --vencido` (sin modelo, o de otro día y ≥ 4 h ART), con `pip install` de las
  versiones del lock; `derive.yml` también entrena. Con 2,3 días de entrenamiento y 1 de prueba empata con
  la persistencia (MAE bicis 0,59 vs 0,50 a 15 min, 1,31 vs 1,29 a 60): falta historial. Pendiente: clima
  como variable, mostrarlo en la web donde `useful`.
- `src/mibici/derive.py`: **el cron de GitHub no dispara en este repo** (cero corridas `schedule`), así que
  la recolección llama a `mibici.derive` después de cada observación: clima + perfiles + actividad +
  evaluación si tienen más de 55 min, corredores y rescate una vez por día, camión cada 3 h, feriados una vez por día (6 h ART). `continue-on-error` para no perder la observación.
  `.github/workflows/derive.yml` (manual) fuerza todo con `--forzar`.
- `.github/workflows/ci.yml`: job `python` (ruff + pytest) y job `web` (prettier, vitest, build), ignorando
  commits de datos.

### Web (`web/`)

- Vite + TypeScript sin framework + MapLibre GL v6, mapa base OpenFreeMap positron. vitest y prettier (sin
  punto y coma, comillas simples, ancho 110).
- `src/data.ts`: en producción lee `data/` desde `raw.githubusercontent.com` (permite CORS); en desarrollo, un
  plugin de `vite.config.ts` sirve `../data` (o `MIBICI_DATA_DIR`) en `/data/`.
- `src/logic.ts` (lógica pura, con tests), `src/chart.ts` (gráfico SVG del día típico), `src/main.ts`.
- MapLibre v6 necesita `setWorkerUrl` con el worker importado como `?url`; si no, el worker no carga.
- Paleta de estados (siempre con número/etiqueta, nunca solo color): ok #0aac23, pocas #fbb315 (texto oscuro),
  sin #dc3c3d, fuera de servicio #9c9c9c. Serie azul #257de0. Rampa azul secuencial para "qué tan seguido".
- Modo oscuro: `src/theme.ts` (sistema o elección guardada en localStorage `tema`; un script en `index.html`
  lo aplica antes del primer pintado). Los colores de la interfaz y del gráfico son variables CSS
  (`:root[data-theme='dark']`), así que cambiar de tema no redibuja nada; el mapa cambia entre los estilos
  OpenFreeMap `positron` y `dark`, y `addLayers()` vuelve a agregar las capas en `style.load`. Valores oscuros
  de la paleta dataviz: superficie #191919, serie #338ced, grilla #303030, rampa validada con el script.
- Clima: `src/weather.ts` (lógica pura con tests: códigos WMO a texto, hora actual del pronóstico a ≤90 min,
  primera lluvia en 6 h con ≥0,2 mm o código de lluvia). Lee `data/derived/clima_pronostico.json` y lo
  muestra en la barra de resumen; si el archivo falta o es viejo, no muestra nada.
- Planificador de viaje: `src/trip.ts` (lógica pura con tests). Candidatas a ≤900 m en línea recta (si hay
  menos de 3, las 3 más cercanas), activas para retirar/devolver. Tiempos con factor de rodeo 1,3, a pie
  80 m/min y en bici 250 m/min; la llegada a la entrega sale de la estación de retiro recomendada.
  Estimación a la llegada = actual + (perfil[franja llegada] − perfil[franja ahora]) si es el mismo tipo de
  día; chance baja si < 1 o vacía/llena ≥ 50 % del tiempo a esa hora, media si < 3 o ≥ 20 %. Orden: minutos
  a pie + penalización (0/4/15). Cuando exista el modelo, reemplazar `expectedAt` por su pronóstico. En
  `main.ts` el modo viaje usa un clic general del mapa (sobre una estación toma su ubicación), marcadores A/B
  arrastrables (el `Marker` de MapLibre pisa `transform`: la gota rotada va en un elemento interno) y
  feature-state `trip` para el anillo de las recomendadas.
- Direcciones: `src/geocode.ts` (Nominatim, limitado al rectángulo de Rosario; solo al enviar y como mucho
  1 por segundo, por la política del servidor público: nada de autocompletar). Recorridos: `src/route.ts`
  (OSRM de FOSSGIS, `routing.openstreetmap.de/routed-foot|routed-bike`; cacheado por URL; si falla, línea
  recta con el tiempo estimado). **En bici el tiempo es la distancia del recorrido a 15 km/h** (`legMinutes`), no
  la duración de OSRM: en 10 viajes entre estaciones OSRM daba ~13 km/h (151 min) y Google Maps ~17 km/h (131
  min); 15 km/h da 141. A pie se usa la duración de OSRM. Recalibrar con viajes reales (el portal de datos de
  la Municipalidad estaba caído y bloquea el exterior; Julián tampoco pudo abrirlo). Se piden 3 tramos (a pie, bici, a pie) cuando cambian A, B o las
  estaciones recomendadas (`routeKey`); los tiempos del resumen y de las recomendadas pasan a ser los del
  recorrido. Capas `trip-bike` (con borde) y `trip-walk` (puntos) debajo de las estaciones. Los dos hosts
  están permitidos en el entorno de Claude; en Playwright, servir sus respuestas con `page.route` + curl
  (no ignorar errores de certificado).
- Ciclovías en la web: capa `bike-lanes` (verde azulado #0d7f73 / #3fb8a8, carriles pintados más
  transparentes) debajo del recorrido y las estaciones. En la leyenda, un botón "Ciclovías" la muestra u
  oculta (`visibility` de la capa; elección en localStorage `ciclovias`, que se respeta al cambiar de tema
  porque `addLayers` la lee). El archivo se pide
  después de los datos principales. **Se reintroduce de a un paso**: una versión que sumaba a la vez la
  capa, un botón para ocultarla y recorridos que prefieren ciclovías (commit dcc737d, revertido en 72c799b)
  hacía que en la compu de Julián la página se desplazara sola al cargar; no se pudo reproducir en
  Playwright (varios tamaños y escalas de Windows). Próximos pasos, cada uno probado por Julián antes del
  siguiente: botón para ocultar la capa (hecho) y elección de recorridos por ciclovía (hecho).
- Recorridos por ciclovía: `src/bikelanes.ts` (lógica pura con tests): grilla de ~200 m de tramos,
  `laneMeters` (muestras cada 10 m a ≤15 m de una ciclovía), `nearestLanePoint` y `chooseRoute` (minimiza
  minutos − 2 × km por ciclovía, tope 25 % sobre el más rápido). `fetchBike` (route.ts) compara las
  alternativas de OSRM (`alternatives=3`) con dos recorridos forzados por puntos de ciclovía cerca de la
  mitad y de los tercios (`continue_straight=true`); forzar cerca de los extremos dio peor en viajes reales.
  Limitación: una ciclovía paralela a 2–3 cuadras que ninguna alternativa toma no se encuentra. Cuando llega
  el recorrido, `renderTrip(true)` redibuja con el plan ya calculado (no recalcula ni vuelve a pedir); al
  cargar las ciclovías, un viaje ya armado pide su recorrido una sola vez más. Probado: el panel se dibuja 3
  veces al cargar y después queda quieto; 6 pedidos de recorrido por viaje.
- Actividad (historia: hoy vive en "Cómo se mueve Rosario", ver abajo): `src/activity.ts` (lógica pura con tests: `bikesOut` = flota − bicis estacionadas
  habilitadas o no, `topStations`, `peakBucket`) sobre `data/derived/activity.json`, que se pide después de
  lo principal. Botón "📊 Actividad" en la barra (`?actividad`, cierra el viaje y al revés): bicis en la calle
  ahora, gráfico del día típico (`renderActivityChart` en `chart.ts`, una serie con área suave y "ahora"),
  préstamos por día y top 8 que más prestan/reciben con barra fina; un clic abre la estación con "←
  Actividad" para volver. El panel de estación suma "presta ≈ X y recibe ≈ Y por día". Probado con el build
  de producción en 4 tamaños: página quieta, panel dibujado una vez, sin errores.
- Actividad en el mapa: `activity.json` trae por estación `net` (bicis netas por hora, por tipo de día y
  hora ART, sin camión). `stationFlows` (activity.ts) da movimientos por día, balance de la hora y escala
  del círculo (0,6–1,5, raíz de movimientos / máximo); `flowOf`: ≤−3 se vacía rápido, ≤−1 se vacía, <1
  pareja, <3 se llena, si no se llena rápido. Divergente rojo #c62f30/#f08a8b, gris #b0b0b0, azul
  #6aabf1/#1f63b8 (sin datos #dcdcdc), texto blanco u oscuro según el fondo; la leyenda cambia con la
  vista. Las capas leen `color`, `ink` y `size` de cada estación (en el mapa normal `size` = 1).
- Dónde faltan ciclovías en la web: sección al final del panel de Actividad (top 8 de
  `data/derived/corredores.json`, que se pide aparte) y capas `corridors-casing`/`corridors` (violeta de la
  paleta #6a4ce2 / #9887ef, ancho por km/día) entre las ciclovías y el recorrido, visibles solo en la vista de
  actividad (`visibility`, sin `setData`). Lógica pura en `src/corridors.ts` (`betweenText` con "e" antes de
  sonido i, `corridorsGeoJSON`, `corridorBounds`). Un clic en la lista resalta el corredor (feature-state
  `focused`) y lo encuadra. Probado en 3 tamaños: página quieta, sin errores. En celular la hoja tapa casi
  todo el mapa al encuadrar (igual que en los rankings de estaciones).
- Bici al rescate en la web: `src/rescue.ts` (`projection`, `riskOf`, `rescueOf` solo en estaciones que prestan
  y reciben: las que se apagan vacías siguen recibiendo, figuran fuera de servicio y mandaban a devolver
  ahí (Parque Independencia, "Estación de Prueba"; reportado por Julián); `rescueList` por urgencia). Sección arriba
  en el panel de Actividad (hasta 5 que se vacían y 5 que se llenan, clic abre la estación) con la nota de
  acierto de `rescate.json` (se carga junto con `activity.json` para dibujar el panel una vez), y aviso
  "🦸 Bici al rescate" en el panel de estación. Probado en 3 tamaños: quieta, sin errores. Siguiente paso
  (después de que Julián lo pruebe): que el planificador sugiera devolver donde ayuda.
- Camión en la web: `src/truck.ts` (lógica pura con tests: `busyHours` junta horas con ≥ mitad del pico,
  `patternText`, `lastVisitText` "hoy/ayer a las…" en hora argentina con `argentinaTime`, no `Intl` que en
  Node da 12 h, `truckPatterns`). Sección "🚚 Camión de reposición" en Actividad después del rescate
  (por día, horas, hasta 6 horarios fijo/a veces, clic abre la estación) y línea "🚚 Camión" en el panel
  de estación (horarios + último paso). `camion.json` se carga con `activity.json` y `rescate.json`.
- **Bici al rescate en el mapa** (paso 1 del rediseño: lo útil en el mapa, el análisis aparte): anillo
  magenta (#e24d8b / #ee7fac, capa `stations-rescue` debajo de las estaciones, propiedad `rescue`) en las
  estaciones donde ayudás según el modo (`NEED_FOR_MODE`: retirar → las que se llenan, dejar → las que se
  vacían), entrada en la leyenda y aviso flotante `#rescue-chip` (`chipText`; cada clic abre la siguiente,
  × lo oculta hasta recargar). No durante un viaje. Arriba a la izquierda en compu; en celular abajo a la
  izquierda y se oculta con la hoja abierta. `renderChip` corre en cada `refreshMap`.
- **"Cómo se mueve Rosario"** (paso 2): página aparte `web/analisis.html` + `src/analysis.ts` (Vite
  multipágina en `vite.config.ts`), tipo informe que se desplaza. A Julián no le gustaba el panel de
  Actividad (primero todo junto, después en pestañas): costaba encontrar las cosas. Ahora el mapa queda
  para el uso diario (retirar, dejar, viaje, cerca mío, rescate) y el botón "📊 Cómo se mueve Rosario" es
  un link; `?actividad` redirige a la página nueva. Secciones: números (en la calle ahora, préstamos/día,
  flota), selector de tipo de día fijo arriba (gráfico y mapa), día típico, mapa de estaciones que se
  vacían/llenan con control de hora (clic → popup con link `./?estacion=ID`), rankings, camión, mapa de
  ciclovías + corredores (clic en la lista o la línea lo resalta y encuadra) y acierto del rescate. Los
  mapas usan `cooperativeGestures` (textos en español) para no capturar el desplazamiento de la página.
  Textos en `src/report.ts` (funciones puras con tests); lo compartido entre páginas en `src/ui.ts`
  (estilos y colores del mapa, `laneLayer`, `FLOW_STYLE`, formatos, preferencias). Probado en 3 tamaños:
  quieta al cargar, sin errores.
- **`refreshMap` encadena los `setData`**: dos seguidos (datos principales y actividad al abrir con
  `?actividad`) dejaban zonas del mapa con datos viejos en MapLibre 6. Probado: con la cadena se ve bien.
- `.github/workflows/pages.yml` publica en https://julianmmz.github.io/mibici-pronostico/ cuando cambia
  `web/` (Pages configurado con fuente "GitHub Actions"). Los datos no necesitan redeploy.

## Próximos pasos (en orden)

1. (Hecho: el repo es público.) Dejar correr la recolección 2–4 semanas.
2. Análisis exploratorio (notebook o script): curvas por estación, hora y día; estaciones que se vacían o
   llenan; frecuencia real de las observaciones (los cron de Actions se atrasan).
3. Modelo: hecho el primer gradient boosting (`model.py`, `train.py`), reentrenado cada día. Falta que le
   gane a la persistencia (más historial; probar clima como variable).
4. Web: ya tiene estado actual y día típico. Falta sumar el pronóstico (precalculado en un workflow y
   publicado como JSON en `data/derived/`).
5. Alertas (bot de Telegram o notificaciones web).
6. Reposiciones con camión: hecho (`camion.py`, `truck.ts`). Revisar con más semanas si aparecen más
   horarios fijos y si conviene separar sábado de domingo.
7. Bici al rescate en el planificador de viaje (sugerir devolver donde ayuda, etiqueta "🦸 ayudás").

## Comandos

```bash
uv sync
uv run python -m mibici.collect   # una observación a data/
uv run python -m mibici.profiles  # día típico a data/derived/
uv run python -m mibici.feriados  # feriados a data/feriados.csv
uv run python -m mibici.evaluate  # evaluación de los métodos de pronóstico
uv run python -m mibici.clima     # clima reciente y pronóstico de Open-Meteo
uv run python -m mibici.activity  # actividad estimada de los últimos 7 días
uv run --group modelo python -m mibici.train  # entrena y evalúa el modelo
uv run python -m mibici.model     # pronóstico desde la última observación
uv run python -m mibici.derive    # lo que corre la recolección (--forzar para recalcular todo)
uv run pytest
uv run ruff format . && uv run ruff check .
cd web && npm install && npm run dev   # mapa en desarrollo con los datos locales
cd web && npm run format && npm test && npm run build
```

## Convenciones

- Código, comentarios, commits y documentación en español.
- Lógica nueva con tests. El recolector no debe sumar dependencias externas.
