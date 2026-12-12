from datetime import UTC, date, datetime, timedelta

from mibici.forecast import (
    Persistence,
    Snapshots,
    State,
    TypicalDay,
    TypicalTrend,
)
from mibici.history import Observation
from mibici.profiles import bucket, day_type

T0 = datetime(2026, 12, 1, 3, tzinfo=UTC)  # martes 1/12 00:00 en Argentina


def alternating(days: int, start: datetime = T0) -> Snapshots:
    """Una estación (id 1) que alterna 0 y 10 bicis cada media hora, con fotos cada 5 minutos."""
    times, states = [], []
    for i in range(days * 288):
        moment = start + timedelta(minutes=5 * i)
        bikes = 10 if bucket(moment) % 2 else 0
        times.append(moment)
        states.append({1: State(bikes, 20 - bikes, True, True)})
    return Snapshots(times, states)


def test_desde_observaciones_agrupa_por_momento_y_ordena():
    snaps = Snapshots.from_observations(
        [
            Observation("2026-12-01T03:05:00Z", 1, 4, 6, 0, 0, True, True),
            Observation("2026-12-01T03:00:00Z", 1, 3, 7, 0, 0, True, True),
            Observation("2026-12-01T03:00:00Z", 2, 0, 9, 0, 0, False, True),
        ]
    )
    assert snaps.times == [T0, T0 + timedelta(minutes=5)]
    assert snaps.states[0][2] == State(0, 9, False, True)
    assert not snaps.states[0][2].active


def test_estado_vigente_y_huecos():
    snaps = alternating(1)
    assert snaps.at(T0 + timedelta(minutes=7)) is snaps.states[1]
    assert snaps.at(T0 - timedelta(minutes=1)) is None
    # En un hueco de más de 10 minutos no se sabe cómo estaba.
    gapped = Snapshots([T0, T0 + timedelta(minutes=30)], [{}, {}])
    assert gapped.at(T0 + timedelta(minutes=9)) is not None
    assert gapped.at(T0 + timedelta(minutes=11)) is None
    # Después de la última foto tampoco: no sabemos si algo cambió.
    last = snaps.times[-1]
    assert snaps.at(last) is snaps.states[-1]
    assert snaps.at(last + timedelta(minutes=1)) is None


def test_recorte_por_tiempo():
    snaps = alternating(1)
    part = snaps.between(T0 + timedelta(hours=1), T0 + timedelta(hours=2))
    assert len(part) == 12
    assert part.times[0] == T0 + timedelta(hours=1)


def test_persistencia():
    assert Persistence().predict(1, T0, State(3, 7, True, True), timedelta(minutes=30)) == (
        3.0,
        7.0,
    )


def test_dia_tipico_aprende_el_patron():
    model = TypicalDay()
    model.fit(alternating(7))
    now = datetime(2026, 12, 9, 15, 0, tzinfo=UTC)  # miércoles 12:00 ART, franja par: 0 bicis
    assert model.predict(1, now, State(0, 20, True, True), timedelta(minutes=30)) == (10.0, 10.0)
    assert model.predict(1, now, State(0, 20, True, True), timedelta(minutes=60)) == (0.0, 20.0)


def test_sin_historial_usa_la_persistencia():
    for model in (TypicalDay(), TypicalTrend()):
        model.fit(Snapshots([], []))
        assert model.predict(1, T0, State(4, 6, True, True), timedelta(minutes=15)) == (4.0, 6.0)


def test_tendencia_tipica_suma_el_cambio_habitual_y_respeta_los_limites():
    model = TypicalTrend()
    model.fit(alternating(7))
    now = datetime(2026, 12, 9, 15, 0, tzinfo=UTC)  # franja par: suele pasar de 0 a 10 bicis
    assert model.predict(1, now, State(2, 18, True, True), timedelta(minutes=30)) == (12.0, 8.0)
    # No puede haber más bicis que lugares en uso, ni menos de cero.
    assert model.predict(1, now, State(15, 5, True, True), timedelta(minutes=30)) == (20.0, 0.0)


def test_feriado_usa_el_perfil_del_domingo():
    # Domingos con 10 bicis todo el día; el resto de los días, 0.
    times, states = [], []
    for i in range(14 * 288):
        moment = T0 + timedelta(minutes=5 * i)
        bikes = 10 if day_type(moment) == "domingo" else 0
        times.append(moment)
        states.append({1: State(bikes, 20 - bikes, True, True)})
    navidad = datetime(2026, 12, 25, 18, tzinfo=UTC)  # viernes 25/12, 15:00 ART
    with_holiday, without = TypicalDay({date(2026, 12, 25)}), TypicalDay()
    for model in (with_holiday, without):
        model.fit(Snapshots(times, states))
    current = State(0, 20, True, True)
    assert with_holiday.predict(1, navidad, current, timedelta(minutes=30))[0] == 10.0
    assert without.predict(1, navidad, current, timedelta(minutes=30))[0] == 0.0
