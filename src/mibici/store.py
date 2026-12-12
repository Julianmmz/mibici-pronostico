"""Almacenamiento del historial en archivos CSV versionados en git.

Formato (pensado para que el repo no crezca de más):

- `data/status/AAAA/MM/AAAA-MM-DD.csv`: un archivo por día (hora de Argentina). La primera
  observación del día guarda todas las estaciones; después solo se agregan las estaciones
  que cambiaron. Así cada día se puede reconstruir completo con su propio archivo.
- `data/stations.csv`: datos fijos de cada estación (nombre, ubicación, capacidad).
- `data/state.json`: último estado conocido, para saber qué cambió.
"""

from __future__ import annotations

import csv
import json
from datetime import UTC, datetime, timedelta, timezone
from io import StringIO
from pathlib import Path

from .gbfs import StationInfo, StatusSnapshot

ARGENTINA = timezone(timedelta(hours=-3), "ART")

STATUS_COLUMNS = [
    "observed_at",
    "station_id",
    "bikes",
    "docks",
    "bikes_disabled",
    "docks_disabled",
    "renting",
    "returning",
]
STATION_COLUMNS = ["station_id", "name", "lat", "lon", "address", "capacity"]


def day_file(data_dir: Path, moment: datetime) -> Path:
    local = moment.astimezone(ARGENTINA)
    return data_dir / "status" / f"{local:%Y}" / f"{local:%m}" / f"{local:%Y-%m-%d}.csv"


def iso_utc(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_state(path: Path) -> dict:
    if not path.exists():
        return {"updated_at": None, "stations": {}}
    return json.loads(path.read_text())


def save_state(path: Path, snapshot: StatusSnapshot) -> None:
    state = {
        "updated_at": iso_utc(snapshot.updated_at),
        "stations": {str(s.station_id): list(s.values()) for s in snapshot.stations},
    }
    path.write_text(json.dumps(state, separators=(",", ":"), sort_keys=True) + "\n")


def append_snapshot(data_dir: Path, snapshot: StatusSnapshot) -> int:
    """Agrega la observación al archivo del día. Devuelve cuántas filas escribió.

    No escribe nada si el feed no se actualizó desde la última vez.
    """
    state_path = data_dir / "state.json"
    state = load_state(state_path)
    stamp = iso_utc(snapshot.updated_at)
    if state["updated_at"] == stamp:
        return 0

    path = day_file(data_dir, snapshot.updated_at)
    new_day = not path.exists()
    previous: dict[str, list[int]] = {} if new_day else state["stations"]

    rows = [
        [stamp, s.station_id, *s.values()]
        for s in snapshot.stations
        if previous.get(str(s.station_id)) != list(s.values())
    ]

    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", newline="") as f:
        writer = csv.writer(f)
        if new_day:
            writer.writerow(STATUS_COLUMNS)
        writer.writerows(rows)

    save_state(state_path, snapshot)
    return len(rows)


def write_stations(data_dir: Path, stations: list[StationInfo]) -> bool:
    """Reescribe `stations.csv` si cambió. Devuelve True si hubo cambios."""
    path = data_dir / "stations.csv"
    lines = [STATION_COLUMNS] + [
        [s.station_id, s.name, f"{s.lat:.6f}", f"{s.lon:.6f}", s.address, s.capacity]
        for s in stations
    ]
    buffer = StringIO()
    csv.writer(buffer, lineterminator="\n").writerows(lines)
    content = buffer.getvalue()
    if path.exists() and path.read_text() == content:
        return False
    data_dir.mkdir(parents=True, exist_ok=True)
    path.write_text(content)
    return True
