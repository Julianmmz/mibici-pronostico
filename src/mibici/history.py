"""Reconstrucción de la serie completa a partir de los archivos diarios."""

from __future__ import annotations

import csv
from collections.abc import Iterator
from dataclasses import dataclass, replace
from pathlib import Path


@dataclass(frozen=True, slots=True)
class Observation:
    observed_at: str
    station_id: int
    bikes: int
    docks: int
    bikes_disabled: int
    docks_disabled: int
    renting: bool
    returning: bool


def read_day(path: Path) -> Iterator[Observation]:
    with path.open(newline="") as f:
        for row in csv.DictReader(f):
            yield Observation(
                observed_at=row["observed_at"],
                station_id=int(row["station_id"]),
                bikes=int(row["bikes"]),
                docks=int(row["docks"]),
                bikes_disabled=int(row["bikes_disabled"]),
                docks_disabled=int(row["docks_disabled"]),
                renting=row["renting"] == "1",
                returning=row["returning"] == "1",
            )


def expand_day(path: Path) -> list[Observation]:
    """Devuelve el estado de todas las estaciones en cada momento observado del día.

    El archivo solo guarda cambios; acá se completa cada momento con el último valor conocido
    de las estaciones que no cambiaron.
    """
    by_time: dict[str, list[Observation]] = {}
    for obs in read_day(path):
        by_time.setdefault(obs.observed_at, []).append(obs)

    current: dict[int, Observation] = {}
    expanded: list[Observation] = []
    for stamp in sorted(by_time):
        for obs in by_time[stamp]:
            current[obs.station_id] = obs
        expanded.extend(replace(obs, observed_at=stamp) for _, obs in sorted(current.items()))
    return expanded
