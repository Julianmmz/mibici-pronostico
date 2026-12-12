"""Lectura del feed GBFS oficial de Mi Bici Tu Bici (Rosario).

El sistema publica GBFS v1 en https://www.mibicitubici.gob.ar/opendata/gbfs.json, con datos
que se actualizan cada minuto (ttl 60). No envía cabeceras CORS, así que un navegador no puede
leerlo directamente: por eso guardamos los datos nosotros.
"""

from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime

BASE_URL = "https://www.mibicitubici.gob.ar/opendata"
USER_AGENT = "mibici-pronostico (+https://github.com/Julianmmz/mibici-pronostico)"


@dataclass(frozen=True, slots=True)
class StationStatus:
    station_id: int
    bikes: int
    docks: int
    bikes_disabled: int
    docks_disabled: int
    renting: bool
    returning: bool

    def values(self) -> tuple[int, int, int, int, int, int]:
        """Valores que se comparan para saber si la estación cambió."""
        return (
            self.bikes,
            self.docks,
            self.bikes_disabled,
            self.docks_disabled,
            int(self.renting),
            int(self.returning),
        )


@dataclass(frozen=True, slots=True)
class StationInfo:
    station_id: int
    name: str
    lat: float
    lon: float
    address: str
    capacity: int


@dataclass(frozen=True, slots=True)
class StatusSnapshot:
    updated_at: datetime
    stations: list[StationStatus]


def fetch_feed(name: str, timeout: float = 30) -> dict:
    """Descarga un feed GBFS (`station_status`, `station_information`, ...)."""
    request = urllib.request.Request(
        f"{BASE_URL}/{name}.json",
        headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.load(response)


def _int(value: object, default: int = 0) -> int:
    try:
        return int(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


def parse_status(payload: dict) -> StatusSnapshot:
    stations = [
        StationStatus(
            station_id=_int(s.get("station_id")),
            bikes=_int(s.get("num_bikes_available")),
            docks=_int(s.get("num_docks_available")),
            bikes_disabled=_int(s.get("num_bikes_disabled")),
            docks_disabled=_int(s.get("num_docks_disabled")),
            renting=bool(_int(s.get("is_renting"), 1)),
            returning=bool(_int(s.get("is_returning"), 1)),
        )
        for s in payload["data"]["stations"]
        if _int(s.get("is_installed"), 1)
    ]
    stations.sort(key=lambda s: s.station_id)
    updated_at = datetime.fromtimestamp(_int(payload.get("last_updated")), tz=UTC)
    return StatusSnapshot(updated_at=updated_at, stations=stations)


def parse_information(payload: dict) -> list[StationInfo]:
    stations = [
        StationInfo(
            station_id=_int(s.get("station_id")),
            name=str(s.get("name", "")).strip(),
            lat=float(s.get("lat", 0)),
            lon=float(s.get("lon", 0)),
            address=str(s.get("address", "")).strip(),
            capacity=_int(s.get("capacity")),
        )
        for s in payload["data"]["stations"]
    ]
    stations.sort(key=lambda s: s.station_id)
    return stations
