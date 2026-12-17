import json
from datetime import UTC, datetime, timedelta

import pytest

from mibici import derive
from mibici.store import STATUS_COLUMNS

NOW = datetime(2026, 12, 12, 22, 0, tzinfo=UTC)  # 19:00 en Argentina


@pytest.fixture
def data_dir(tmp_path, monkeypatch):
    day = tmp_path / "status" / "2026" / "12" / "2026-12-12.csv"
    day.parent.mkdir(parents=True)
    rows = [",".join(STATUS_COLUMNS)]
    for minute in range(0, 60, 5):
        rows.append(f"2026-12-12T21:{minute:02d}:00Z,1,{minute // 5},10,0,0,1,1")
    day.write_text("\n".join(rows) + "\n")
    write_generated(tmp_path / "ciclovias.geojson", NOW - timedelta(days=1))  # al día
    write_generated(tmp_path / "calles.json", NOW - timedelta(days=1))
    return tmp_path


@pytest.fixture(autouse=True)
def no_weather(monkeypatch):
    monkeypatch.setattr(derive, "update_weather", lambda d, now: [])


@pytest.fixture(autouse=True)
def bike_lane_calls(monkeypatch):
    calls = []
    monkeypatch.setattr(derive, "update_bike_lanes", lambda d, now: calls.append(now) or 1)
    return calls


@pytest.fixture(autouse=True)
def street_calls(monkeypatch):
    calls = []
    monkeypatch.setattr(derive, "update_streets", lambda d, now: calls.append(now) or 1)
    return calls


@pytest.fixture
def holiday_calls(monkeypatch):
    calls = []
    monkeypatch.setattr(derive, "update_holidays", lambda d: calls.append(d) or True)
    return calls


def write_generated(path, moment):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"generatedAt": moment.strftime("%Y-%m-%dT%H:%M:%SZ")}))


def test_viejo_si_no_existe_no_se_lee_o_paso_el_tiempo(tmp_path):
    path = tmp_path / "x.json"
    assert derive.is_stale(path, NOW)
    path.write_text("no es json")
    assert derive.is_stale(path, NOW)
    write_generated(path, NOW - timedelta(minutes=30))
    assert not derive.is_stale(path, NOW)
    write_generated(path, NOW - timedelta(minutes=56))
    assert derive.is_stale(path, NOW)


def test_recalcula_perfiles_y_evaluacion_cuando_estan_viejos(data_dir, holiday_calls):
    assert derive.run(data_dir, NOW) == [
        "clima",
        "perfiles",
        "actividad",
        "camión",
        "rescate",
        "evaluación",
    ]
    assert (data_dir / "derived" / "profiles.json").exists()
    assert (data_dir / "derived" / "evaluation.json").exists()
    assert holiday_calls == []  # a las 19 no se bajan feriados


def test_no_hace_nada_si_estan_al_dia(data_dir):
    write_generated(data_dir / "derived" / "profiles.json", NOW - timedelta(minutes=10))
    assert derive.run(data_dir, NOW) == []


def test_feriados_una_vez_por_dia_a_las_6(data_dir, holiday_calls):
    six_am = datetime(2026, 12, 13, 9, 10, tzinfo=UTC)  # 06:10 en Argentina
    assert derive.run(data_dir, six_am)[0] == "feriados"
    assert len(holiday_calls) == 1


def test_forzar_recalcula_todo(data_dir, holiday_calls):
    write_generated(data_dir / "derived" / "profiles.json", NOW)
    assert derive.run(data_dir, NOW, force=True) == [
        "feriados",
        "clima",
        "ciclovías",
        "calles",
        "perfiles",
        "actividad",
        "camión",
        "rescate",
        "evaluación",
    ]


def test_si_fallan_los_feriados_sigue_con_el_resto(data_dir, monkeypatch):
    def broken(*_):
        raise OSError("sin red")

    monkeypatch.setattr(derive, "update_holidays", broken)
    monkeypatch.setattr(derive, "update_weather", broken)
    monkeypatch.setattr(derive, "update_bike_lanes", broken)
    monkeypatch.setattr(derive, "update_streets", broken)
    assert derive.run(data_dir, NOW, force=True) == [
        "perfiles",
        "actividad",
        "camión",
        "rescate",
        "evaluación",
    ]


def test_ciclovias_una_vez_por_semana(data_dir, bike_lane_calls):
    assert "ciclovías" not in derive.run(data_dir, NOW)
    write_generated(data_dir / "ciclovias.geojson", NOW - timedelta(days=8))
    write_generated(data_dir / "derived" / "profiles.json", NOW - timedelta(hours=2))
    assert "ciclovías" in derive.run(data_dir, NOW)
    assert len(bike_lane_calls) == 1


def test_corredores_una_vez_por_dia(data_dir, monkeypatch):
    calls = []

    def fake(d):
        calls.append(d)
        write_generated(d / "derived" / "corredores.json", NOW)
        return {}

    monkeypatch.setattr(derive, "write_corridors", fake)
    assert "corredores" in derive.run(data_dir, NOW)
    write_generated(data_dir / "derived" / "profiles.json", NOW - timedelta(hours=2))
    assert "corredores" not in derive.run(data_dir, NOW + timedelta(hours=1))
    assert len(calls) == 1
