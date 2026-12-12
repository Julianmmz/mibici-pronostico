"""Perfil del "día típico" de cada estación.

Para cada estación, tipo de día (hábil, sábado o domingo; un feriado cuenta como domingo) y franja
de 30 minutos (hora de Argentina) calcula el promedio de bicis y anclajes libres, y qué proporción
del tiempo estuvo sin bicis o sin anclajes. Es la base para el mapa web y la línea base contra la
que se va a medir el modelo.

Uso: python -m mibici.profiles [carpeta_de_datos]
Escribe `data/derived/profiles.json`.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from collections.abc import Container, Iterable, Iterator
from datetime import UTC, date, datetime
from pathlib import Path

from .feriados import load_holidays
from .history import Observation, expand_day
from .store import ARGENTINA

BUCKET_MINUTES = 30
BUCKETS = 24 * 60 // BUCKET_MINUTES
DAY_TYPES = ("habil", "sabado", "domingo")


def day_type(moment: datetime, holidays: Container[date] = ()) -> str:
    """Tipo de día en hora argentina. Un feriado se comporta como un domingo."""
    local = moment.astimezone(ARGENTINA)
    if local.date() in holidays:
        return "domingo"
    weekday = local.weekday()
    return DAY_TYPES[0] if weekday < 5 else DAY_TYPES[weekday - 4]


def bucket(moment: datetime) -> int:
    local = moment.astimezone(ARGENTINA)
    return (local.hour * 60 + local.minute) // BUCKET_MINUTES


def _parse(stamp: str) -> datetime:
    return datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


class _Acc:
    __slots__ = ("n", "bikes", "docks", "empty", "full")

    def __init__(self) -> None:
        self.n = self.bikes = self.docks = self.empty = self.full = 0

    def add(self, obs: Observation) -> None:
        self.n += 1
        self.bikes += obs.bikes
        self.docks += obs.docks
        # Solo cuenta como "sin bicis" o "llena" si la estación estaba funcionando.
        self.empty += obs.renting and obs.bikes == 0
        self.full += obs.returning and obs.docks == 0


def build_profiles(observations: Iterable[Observation], holidays: Container[date] = ()) -> dict:
    acc: dict[tuple[int, str, int], _Acc] = defaultdict(_Acc)
    days: dict[str, set[str]] = {t: set() for t in DAY_TYPES}

    for obs in observations:
        moment = _parse(obs.observed_at)
        kind = day_type(moment, holidays)
        days[kind].add(moment.astimezone(ARGENTINA).date().isoformat())
        acc[(obs.station_id, kind, bucket(moment))].add(obs)

    stations: dict[str, dict] = {}
    for station_id in sorted({key[0] for key in acc}):
        per_type = {}
        for kind in DAY_TYPES:
            cells = [acc.get((station_id, kind, b)) for b in range(BUCKETS)]
            if not any(cells):
                continue
            per_type[kind] = {
                "bikes": [round(c.bikes / c.n, 1) if c else None for c in cells],
                "docks": [round(c.docks / c.n, 1) if c else None for c in cells],
                "empty": [round(c.empty / c.n, 2) if c else None for c in cells],
                "full": [round(c.full / c.n, 2) if c else None for c in cells],
            }
        stations[str(station_id)] = per_type

    all_days = sorted(set().union(*days.values()))
    return {
        "generatedAt": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "bucketMinutes": BUCKET_MINUTES,
        "days": {kind: len(days[kind]) for kind in DAY_TYPES},
        "from": all_days[0] if all_days else None,
        "to": all_days[-1] if all_days else None,
        "stations": stations,
    }


def load_observations(data_dir: Path) -> Iterator[Observation]:
    """Recorre todo el historial día por día, sin cargarlo entero en memoria."""
    for path in sorted((data_dir / "status").glob("*/*/*.csv")):
        yield from expand_day(path)


def write_profiles(data_dir: Path) -> dict:
    profiles = build_profiles(load_observations(data_dir), load_holidays(data_dir))
    out = data_dir / "derived" / "profiles.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(profiles, separators=(",", ":"), ensure_ascii=False) + "\n")
    return profiles


def main() -> None:
    data_dir = (
        Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "data"
    )
    profiles = write_profiles(data_dir)
    print(f"{len(profiles['stations'])} estaciones · días {profiles['days']}")


if __name__ == "__main__":
    main()
