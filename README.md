# Mi Bici Pronóstico

**¿Va a haber bici cuando llegue a la estación? ¿Y lugar para dejarla?**

La app oficial de [Mi Bici Tu Bici](https://www.mibicitubici.gob.ar), el sistema de bicicletas públicas de
Rosario, muestra cuántas bicis y anclajes hay _ahora_ en cada estación. Este proyecto busca predecir cómo van a
estar en los próximos minutos y horas, para no llegar a una estación vacía o llena.

> Estado: **recolectando datos.** El pronóstico necesita algunas semanas de historial; mientras tanto, un
> recolector guarda el estado de las ~100 estaciones cada 5 minutos.

## Cómo funciona

```
Feed GBFS oficial ──> recolector (GitHub Actions, cada 5 min) ──> data/ (CSV versionado en git)
                                                                      │
                              próximamente: modelo de pronóstico <────┘ ──> mapa web
```

- **Fuente:** el feed público [GBFS](https://gbfs.org) del sistema
  (`https://www.mibicitubici.gob.ar/opendata/gbfs.json`), que se actualiza cada minuto y no requiere
  registro. No envía cabeceras CORS, así que un navegador no puede leerlo directo: por eso guardamos los
  datos nosotros.
- **Sin servidor:** el recolector corre en GitHub Actions y commitea los datos al repo (el patrón
  _git scraping_). El historial completo queda versionado y es público.

## Datos

| Archivo                            | Contenido                                                             |
| ---------------------------------- | --------------------------------------------------------------------- |
| `data/stations.csv`                | Estaciones: id, nombre, ubicación, dirección y capacidad.             |
| `data/status/AAAA/MM/AAAA-MM-DD.csv` | Estado de las estaciones por día (hora de Argentina).               |
| `data/state.json`                  | Último estado conocido, para detectar cambios.                        |

Columnas de los archivos diarios: `observed_at` (UTC), `station_id`, `bikes`, `docks`, `bikes_disabled`,
`docks_disabled`, `renting`, `returning`.

Para que el repo no crezca de más, **la primera fila de cada día guarda todas las estaciones y después solo
las que cambiaron**. `mibici.history.expand_day()` reconstruye el estado completo en cada momento.

## Desarrollo

Requiere Python 3.12+ y [uv](https://docs.astral.sh/uv/).

```bash
uv sync
uv run python -m mibici.collect   # toma una observación y la guarda en data/
uv run pytest                     # tests
uv run ruff check . && uv run ruff format --check .
```

## Próximos pasos

- [x] Recolector del feed GBFS con historial compacto.
- [ ] Análisis exploratorio: patrones por estación, hora y día; estaciones que se vacían o se llenan.
- [ ] Modelo de pronóstico (bicis y anclajes a 15, 30 y 60 minutos) evaluado contra líneas base simples.
- [ ] Mapa web con el estado actual, el pronóstico y el "día típico" de cada estación.
- [ ] Alertas: "avisame si mi estación se está quedando sin bicis".

## Aviso

Proyecto independiente, sin relación con la Municipalidad de Rosario ni con el operador del sistema. Usa
únicamente el feed de datos abiertos que el sistema publica.
