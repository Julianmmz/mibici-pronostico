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

## Arquitectura actual (v0.1: recolección)

- Python 3.12+, `uv`, `ruff`, `pytest`. El recolector usa **solo la biblioteca estándar** para que el
  workflow sea rápido (no instala nada).
- `src/mibici/gbfs.py`: descarga y parseo del feed.
- `src/mibici/store.py`: guarda en `data/status/AAAA/MM/AAAA-MM-DD.csv` (día en hora argentina). La primera
  observación del día guarda todas las estaciones; después solo las que cambiaron. `data/state.json` tiene
  el último estado; `data/stations.csv` las estaciones.
- `src/mibici/history.py`: `expand_day()` reconstruye el estado completo en cada momento.
- `.github/workflows/collect.yml`: cada 5 min (GitHub puede demorarlo), commitea los datos. **Solo corre si
  el repo es público** (en privados los minutos de Actions no alcanzan: ~8.600 ejecuciones por mes).
- `.github/workflows/ci.yml`: ruff + pytest, ignorando commits de datos.

## Próximos pasos (en orden)

1. Hacer el repo público para que arranque la recolección, y dejarla correr 2–4 semanas.
2. Análisis exploratorio (notebook o script): curvas por estación, hora y día; estaciones que se vacían o
   llenan; frecuencia real de las observaciones (los cron de Actions se atrasan).
3. Modelo: primero líneas base (persistencia, promedio histórico por estación/hora/día), después un modelo
   de gradient boosting con hora, día, feriados, clima y estado reciente. Métrica: error en bicis y acierto
   en "¿va a haber al menos 1 bici / 1 anclaje?". Validación temporal (nunca mezclar futuro en el
   entrenamiento).
4. Web estática (mapa con MapLibre o Leaflet) en GitHub Pages: estado actual, pronóstico y día típico por
   estación. Las predicciones se precalculan en un workflow y se publican como JSON.
5. Alertas (bot de Telegram o notificaciones web).

## Comandos

```bash
uv sync
uv run python -m mibici.collect   # una observación a data/
uv run pytest
uv run ruff format . && uv run ruff check .
```

## Convenciones

- Código, comentarios, commits y documentación en español.
- Lógica nueva con tests. El recolector no debe sumar dependencias externas.
