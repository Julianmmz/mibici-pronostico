from datetime import UTC, date, datetime, timedelta

from mibici.history import Observation
from mibici.rescate import evaluate, projection, risk

# Lunes 14/12/2026 a las 9 de Argentina (12 UTC): día hábil.
NINE = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)


def hourly(values: dict[int, float]) -> dict[str, list[float | None]]:
    return {"habil": [values.get(h) for h in range(24)]}


def test_proyeccion_suma_el_balance_de_cada_hora():
    net = hourly({9: -6.0, 10: 6.0})
    path = projection(net, 5, NINE + timedelta(minutes=30), horizon=60)
    assert len(path) == 12
    assert path[5] == 2.0  # 9:30 a 10:00 pierde 3
    assert path[-1] == 5.0  # 10:00 a 10:30 las recupera


def test_aviso_de_vaciarse_y_de_llenarse():
    # Pierde 6 por hora: con 2 bicis queda en menos de media bici a los 20 minutos.
    assert risk(hourly({9: -6.0}), 2, 8, NINE) == ("bicis", 20)
    assert risk(hourly({9: 6.0}), 8, 2, NINE) == ("lugares", 20)
    assert risk(hourly({9: -1.0}), 8, 2, NINE) is None
    # Sin datos de balance no se avisa nada, salvo que ya esté vacía.
    assert risk(None, 5, 5, NINE) is None
    assert risk(None, 0, 10, NINE) == ("bicis", 0)
    # Vacía pero recibiendo: no hace falta rescate.
    assert risk(hourly({9: 6.0}), 0, 10, NINE) is None


def day(base: datetime, empties: bool) -> list[Observation]:
    """De 8 a 11, con 20 anclajes. La estación 1 tiene 3 bicis, desde las 9 pierde una cada 10 min
    y a las 10:30 vuelve a tener 3; la 2 tiene siempre 10."""
    observations = []
    for k in range(0, 3 * 60 + 1, 5):
        at = base - timedelta(hours=1) + timedelta(minutes=k)
        minutes = k - 60  # desde las 9
        bikes = 3
        if empties and 0 <= minutes < 90:
            bikes = max(0, 2 - minutes // 10)
        stamp = at.strftime("%Y-%m-%dT%H:%M:%SZ")
        observations.append(Observation(stamp, 1, bikes, 20 - bikes, 0, 0, True, True))
        observations.append(Observation(stamp, 2, 10, 10, 0, 0, True, True))
    return observations


def test_evaluacion_dejando_un_dia_afuera():
    days = {
        date(2026, 12, 14): day(NINE, empties=True),
        date(2026, 12, 15): day(NINE + timedelta(days=1), empties=True),
    }
    report = evaluate(days)
    assert report["testedDays"] == ["2026-12-14", "2026-12-15"]
    bikes = report["bikes"]
    assert bikes["events"] > 0 and bikes["hits"] > 0
    assert bikes["precision"] == 1.0  # la estación 2 nunca avisa
    assert report["docks"]["alerts"] == 0


def test_sin_otro_dia_del_mismo_tipo_no_evalua():
    report = evaluate({date(2026, 12, 14): day(NINE, empties=True)})
    assert report["testedDays"] == [] and report["samples"] == 0
