from datetime import UTC, datetime, timedelta

from mibici.activity import Frame
from mibici.camion import Event, build, detect, observed_days, patterns
from mibici.history import Observation

MONDAY = datetime(2026, 12, 14, 3, 0, tzinfo=UTC)  # medianoche del lunes en Argentina


def series(start: datetime, values: list[int], station: int = 1, step: int = 5) -> list[Frame]:
    return [Frame(start + timedelta(minutes=k * step), {station: v}) for k, v in enumerate(values)]


def test_detecta_el_camion_y_descarta_lo_que_se_deshace():
    # Saca 7 y los "devuelve" a los 5 min: ruido. Saca 8 y pone 7 cuarenta minutos después: camión.
    frames = series(MONDAY, [10, 10, 3, 10, 10, 2] + [2] * 7 + [9, 9])
    events = detect(frames)
    assert [(e.change, e.noise) for e in events] == [(-7, True), (7, True), (-8, False), (7, False)]
    # Un salto después de un hueco de más de 10 minutos no cuenta.
    gap = [Frame(MONDAY, {1: 10}), Frame(MONDAY + timedelta(minutes=30), {1: 2})]
    assert detect(gap) == []
    # De a una bici (gente) tampoco.
    assert detect(series(MONDAY, [10, 9, 8, 7, 6, 5, 4])) == []


def test_dias_observados_por_tipo():
    # Lunes completo (24 h cada 5 min) y solo 2 horas del martes.
    frames = series(MONDAY, [5] * (24 * 12)) + series(MONDAY + timedelta(days=1), [5] * 24)
    assert observed_days(frames) == {"habil": ["2026-12-14"], "finde": []}


def visit(day: int, hour: int, minute: int, change: int) -> Event:
    # 14 = lunes; la hora es de Argentina (UTC−3).
    return Event(datetime(2026, 12, day, hour + 3, minute, tzinfo=UTC), 1, change)


def test_regular_a_veces_y_sin_horario():
    days = {"habil": ["2026-12-14", "2026-12-15", "2026-12-16"], "finde": []}
    events = [
        visit(14, 19, 5, 7),
        visit(15, 20, 20, 8),
        visit(16, 19, 40, 6),  # todas las tardes, en 90 minutos: regular
        visit(14, 7, 10, 6),
        visit(16, 7, 40, 6),  # dos mañanas: a veces
        visit(15, 12, 0, 9),  # una sola vez: sin horario
    ]
    found = patterns(events, days)
    assert [(p["from"], p["to"], p["days"], p["level"]) for p in found] == [
        ("19:00", "20:30", 3, "regular"),
        ("7:00", "7:45", 2, "a veces"),
    ]
    assert found[0]["direction"] == "pone" and found[0]["bikes"] == 7


def test_resumen():
    obs = []
    for k, bikes in enumerate([10, 10, 2, 2, 2]):
        stamp = (MONDAY + timedelta(hours=12, minutes=5 * k)).strftime("%Y-%m-%dT%H:%M:%SZ")
        obs.append(Observation(stamp, 1, bikes, 20 - bikes, 0, 0, True, True))
    report = build(obs, now=MONDAY + timedelta(hours=13))
    station = report["stations"]["1"]
    assert station["removed"] == 8 and station["visits"] == 1
    assert station["recent"] == [["2026-12-14T15:10:00Z", -8]]
    assert report["visitsPerDay"] is None  # ningún día completo todavía
