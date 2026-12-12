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
Feed GBFS oficial ──> recolector (Actions, cada 5 min) ──> data/status/*.csv ──> perfiles (Actions, cada hora)
                                                            data/state.json          data/derived/profiles.json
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
  [ArgentinaDatos](https://github.com/enzonotario/esjs-argentina-datos-api) y se actualiza cada semana.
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
- El estado se refleja en la URL (`?modo=dejar&estacion=12`) para compartir un link directo.
- Los estados no dependen solo del color: cada estación lleva su número y cada estado su etiqueta.
- **Modo oscuro:** sigue la configuración del sistema y se puede forzar con el botón 🌙/☀️ (queda guardado).

## Datos

| Archivo                            | Contenido                                                             |
| ---------------------------------- | --------------------------------------------------------------------- |
| `data/stations.csv`                | Estaciones: id, nombre, ubicación, dirección y capacidad.             |
| `data/status/AAAA/MM/AAAA-MM-DD.csv` | Estado de las estaciones por día (hora de Argentina).               |
| `data/state.json`                  | Último estado conocido, para detectar cambios.                        |
| `data/derived/profiles.json`       | Día típico por estación (lo genera `mibici.profiles`).                |
| `data/feriados.csv`                | Feriados nacionales: fecha, tipo y nombre (lo genera `mibici.feriados`). |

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
- [ ] Modelo de pronóstico (bicis y anclajes a 15, 30 y 60 minutos) evaluado contra líneas base simples.
- [x] Mapa web con el estado actual y el "día típico" de cada estación.
- [x] Modo oscuro.
- [ ] Pronóstico en el mapa.
- [ ] Alertas: "avisame si mi estación se está quedando sin bicis".

## Aviso

Proyecto independiente, sin relación con la Municipalidad de Rosario ni con el operador del sistema. Usa
únicamente el feed de datos abiertos que el sistema publica.
