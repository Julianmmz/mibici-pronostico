import json
from datetime import UTC, datetime
from pathlib import Path

from mibici.gbfs import parse_information, parse_status

FIXTURES = Path(__file__).parent / "fixtures"


def load(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}.json").read_text())


def test_parse_status_feed_real():
    snapshot = parse_status(load("station_status"))
    assert len(snapshot.stations) > 90
    assert snapshot.updated_at.tzinfo == UTC
    first = snapshot.stations[0]
    assert first.station_id == 1
    assert first.bikes >= 0 and first.docks >= 0
    ids = [s.station_id for s in snapshot.stations]
    assert ids == sorted(ids)


def test_parse_status_descarta_estaciones_no_instaladas():
    payload = {
        "last_updated": 1_700_000_000,
        "data": {
            "stations": [
                {"station_id": 2, "num_bikes_available": 3, "is_installed": 1},
                {"station_id": 1, "num_bikes_available": 5, "is_installed": 0},
            ]
        },
    }
    snapshot = parse_status(payload)
    assert [s.station_id for s in snapshot.stations] == [2]
    assert snapshot.updated_at == datetime.fromtimestamp(1_700_000_000, tz=UTC)


def test_parse_status_tolera_campos_faltantes_o_invalidos():
    payload = {
        "last_updated": 1,
        "data": {"stations": [{"station_id": "7", "num_bikes_available": None}]},
    }
    (station,) = parse_status(payload).stations
    assert station.station_id == 7
    assert station.bikes == 0
    assert station.renting and station.returning


def test_parse_information_feed_real():
    stations = parse_information(load("station_information"))
    castagnino = next(s for s in stations if s.station_id == 1)
    assert castagnino.name == "Museo Castagnino"
    assert castagnino.capacity == 20
    # Todas las estaciones caen en Rosario.
    assert all(-33.1 < s.lat < -32.8 and -60.8 < s.lon < -60.5 for s in stations)
