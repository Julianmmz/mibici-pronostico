import csv
from datetime import UTC, datetime

from mibici.gbfs import StationInfo, StationStatus, StatusSnapshot
from mibici.history import expand_day
from mibici.store import append_snapshot, day_file, write_stations


def station(station_id: int, bikes: int, docks: int = 10) -> StationStatus:
    return StationStatus(station_id, bikes, docks, 0, 0, True, True)


def snap(when: str, *stations: StationStatus) -> StatusSnapshot:
    return StatusSnapshot(datetime.fromisoformat(when).replace(tzinfo=UTC), list(stations))


def rows(path):
    with path.open() as f:
        return list(csv.DictReader(f))


def test_el_dia_se_corta_en_hora_argentina(tmp_path):
    # 02:30 UTC del 13/12 son las 23:30 del 12/12 en Argentina.
    moment = datetime(2026, 12, 13, 2, 30, tzinfo=UTC)
    assert day_file(tmp_path, moment).name == "2026-12-12.csv"


def test_primera_observacion_del_dia_guarda_todo_y_despues_solo_cambios(tmp_path):
    first = snap("2026-12-12T12:00:00", station(1, 5), station(2, 3))
    assert append_snapshot(tmp_path, first) == 2

    # Cambia solo la estación 2.
    second = snap("2026-12-12T12:05:00", station(1, 5), station(2, 4))
    assert append_snapshot(tmp_path, second) == 1

    written = rows(day_file(tmp_path, first.updated_at))
    assert [(r["observed_at"], r["station_id"], r["bikes"]) for r in written] == [
        ("2026-12-12T12:00:00Z", "1", "5"),
        ("2026-12-12T12:00:00Z", "2", "3"),
        ("2026-12-12T12:05:00Z", "2", "4"),
    ]


def test_no_duplica_si_el_feed_no_se_actualizo(tmp_path):
    first = snap("2026-12-12T12:00:00", station(1, 5))
    append_snapshot(tmp_path, first)
    assert append_snapshot(tmp_path, first) == 0
    assert len(rows(day_file(tmp_path, first.updated_at))) == 1


def test_un_dia_nuevo_arranca_con_todas_las_estaciones(tmp_path):
    append_snapshot(tmp_path, snap("2026-12-12T12:00:00", station(1, 5), station(2, 3)))
    # 03:05 UTC del 13/12 ya es 13/12 en Argentina, aunque nada haya cambiado.
    next_day = snap("2026-12-13T03:05:00", station(1, 5), station(2, 3))
    assert append_snapshot(tmp_path, next_day) == 2


def test_expand_day_reconstruye_el_estado_completo(tmp_path):
    append_snapshot(tmp_path, snap("2026-12-12T12:00:00", station(1, 5), station(2, 3)))
    append_snapshot(tmp_path, snap("2026-12-12T12:05:00", station(1, 5), station(2, 4)))
    append_snapshot(tmp_path, snap("2026-12-12T12:10:00", station(1, 2), station(2, 4)))

    path = day_file(tmp_path, datetime(2026, 12, 12, 12, tzinfo=UTC))
    full = [(o.observed_at[11:16], o.station_id, o.bikes) for o in expand_day(path)]
    assert full == [
        ("12:00", 1, 5),
        ("12:00", 2, 3),
        ("12:05", 1, 5),
        ("12:05", 2, 4),
        ("12:10", 1, 2),
        ("12:10", 2, 4),
    ]


def test_write_stations_solo_reescribe_si_cambia(tmp_path):
    stations = [StationInfo(1, "Museo Castagnino", -32.954, -60.656, "Oroño 1658", 20)]
    assert write_stations(tmp_path, stations) is True
    assert write_stations(tmp_path, stations) is False
    renamed = [StationInfo(1, "Castagnino", -32.954, -60.656, "Oroño 1658", 20)]
    assert write_stations(tmp_path, renamed) is True
    assert rows(tmp_path / "stations.csv")[0]["name"] == "Castagnino"
