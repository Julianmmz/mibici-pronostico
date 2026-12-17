"""Mantiene al día los archivos derivados, desde la misma corrida de la recolección.

El cron de GitHub Actions casi nunca dispara en este repo, y la recolección sí corre puntual cada
5 minutos (la dispara cron-job.org). Por eso, en vez de workflows programados aparte, la recolección
llama a este módulo después de cada observación y acá se decide qué recalcular:

- perfiles del día típico, actividad, evaluación y clima: si tienen más de 55 minutos;
- feriados: una vez por día, en la primera actualización después de las 6 de la mañana argentina;
- ciclovías (OpenStreetMap): si el archivo tiene más de una semana; calles, si tiene más de un mes;
- pronóstico (si ya hay un modelo entrenado con `mibici.train`): en cada observación.

Uso: python -m mibici.derive [--forzar] [--datos carpeta]
"""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from .activity import write_activity
from .calles import update_streets
from .camion import write_trucks
from .ciclovias import update_bike_lanes
from .clima import update_weather
from .corredores import write_corridors
from .evaluate import write_evaluation
from .feriados import update_holidays
from .model import write_forecast
from .profiles import write_profiles
from .rescate import write_rescue
from .store import ARGENTINA

MAX_AGE = timedelta(minutes=55)
HOLIDAYS_HOUR = 6  # hora argentina
BIKE_LANES_MAX_AGE = timedelta(days=7)
STREETS_MAX_AGE = timedelta(days=30)
CORRIDORS_MAX_AGE = timedelta(days=1)
RESCUE_MAX_AGE = timedelta(days=1)
TRUCKS_MAX_AGE = timedelta(hours=3)


def generated_at(path: Path) -> datetime | None:
    """Momento en que se generó un archivo derivado (su campo `generatedAt`), si se puede leer."""
    try:
        stamp = json.loads(path.read_text())["generatedAt"]
        return datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    except (OSError, ValueError, KeyError, TypeError):
        return None


def is_stale(path: Path, now: datetime, max_age: timedelta = MAX_AGE) -> bool:
    generated = generated_at(path)
    return generated is None or now - generated > max_age


def run(data_dir: Path, now: datetime, force: bool = False) -> list[str]:
    """Recalcula lo que haga falta. Devuelve qué se actualizó."""
    done = []
    # El pronóstico va en cada observación: si el modelo falla, el resto sigue igual.
    try:
        if write_forecast(data_dir) is not None:
            done.append("pronóstico")
    except Exception as error:
        print(f"No se pudo pronosticar: {error}", file=sys.stderr)
    if not force and not is_stale(data_dir / "derived" / "profiles.json", now):
        return done
    # Los perfiles se recalculan una vez por hora, así que esto pasa una vez por día.
    if force or now.astimezone(ARGENTINA).hour == HOLIDAYS_HOUR:
        try:
            if update_holidays(data_dir):
                done.append("feriados")
        except Exception as error:  # sin la fuente de feriados, se sigue con la lista que hay
            print(f"No se pudieron actualizar los feriados: {error}", file=sys.stderr)
    try:
        update_weather(data_dir, now)
        done.append("clima")
    except Exception as error:  # sin Open-Meteo, el clima queda como estaba
        print(f"No se pudo actualizar el clima: {error}", file=sys.stderr)
    if force or is_stale(data_dir / "ciclovias.geojson", now, BIKE_LANES_MAX_AGE):
        try:
            update_bike_lanes(data_dir, now)
            done.append("ciclovías")
        except (
            Exception
        ) as error:  # sin Overpass, quedan las ciclovías que había (se reintenta en 1 h)
            print(f"No se pudieron actualizar las ciclovías: {error}", file=sys.stderr)
    if force or is_stale(data_dir / "calles.json", now, STREETS_MAX_AGE):
        try:
            update_streets(data_dir, now)
            done.append("calles")
        except (
            Exception
        ) as error:  # sin Overpass, quedan las calles que había (se reintenta en 1 h)
            print(f"No se pudieron actualizar las calles: {error}", file=sys.stderr)
    write_profiles(data_dir)
    done.append("perfiles")
    write_activity(data_dir)
    done.append("actividad")
    # Dónde faltan ciclovías: ~5 s y cambia despacio, una vez por día alcanza.
    if force or is_stale(data_dir / "derived" / "corredores.json", now, CORRIDORS_MAX_AGE):
        try:
            if write_corridors(data_dir) is not None:
                done.append("corredores")
        except Exception as error:
            print(f"No se pudieron calcular los corredores: {error}", file=sys.stderr)
    # Reposiciones con camión: cada 3 h, así "pasó hoy a las…" está al día sin recalcular siempre.
    if force or is_stale(data_dir / "derived" / "camion.json", now, TRUCKS_MAX_AGE):
        try:
            write_trucks(data_dir)
            done.append("camión")
        except Exception as error:
            print(f"No se pudieron calcular las reposiciones: {error}", file=sys.stderr)
    # Qué tan seguido aciertan los avisos de "Bici al rescate": cambia con cada día nuevo.
    if force or is_stale(data_dir / "derived" / "rescate.json", now, RESCUE_MAX_AGE):
        try:
            write_rescue(data_dir)
            done.append("rescate")
        except Exception as error:
            print(f"No se pudo evaluar el rescate: {error}", file=sys.stderr)
    if write_evaluation(data_dir) is not None:
        done.append("evaluación")
    return done


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    if "--datos" in args:
        data_dir = Path(args[args.index("--datos") + 1])
    done = run(data_dir, datetime.now(UTC), force="--forzar" in args)
    print(f"Actualizado: {', '.join(done)}" if done else "Los derivados están al día")


if __name__ == "__main__":
    main()
