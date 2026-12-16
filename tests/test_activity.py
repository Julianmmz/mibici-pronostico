from datetime import UTC, date, datetime, timedelta

from mibici.activity import build_activity, frames, movements
from mibici.history import Observation


def obs(stamp: datetime, station_id: int, bikes: int, disabled: int = 0):
    return Observation(
        stamp.strftime("%Y-%m-%dT%H:%M:%SZ"), station_id, bikes, 10, disabled, 0, True, True
    )


# Lunes 14/12/2026 12:00 ART.
T0 = datetime(2026, 12, 14, 15, 0, tzinfo=UTC)


def at(minutes: int) -> datetime:
    return T0 + timedelta(minutes=minutes)


def test_bicis_fuera_de_servicio_cuentan_como_estacionadas():
    # Una bici que se marca como rota no salió de la estación.
    before, after = frames([obs(at(0), 1, 5), obs(at(5), 1, 4, disabled=1)])
    assert before.total == after.total == 5
    assert movements(before, after) == {}


def test_reposicion_con_camion_no_cuenta():
    before, after = frames(
        [obs(at(0), 1, 2), obs(at(0), 2, 20), obs(at(5), 1, 10), obs(at(5), 2, 17)]
    )
    assert movements(before, after) == {2: -3}


def test_prestamos_y_devoluciones_por_estacion_por_dia_observado():
    # 24 h de fotos cada 5 minutos: un día observado.
    # La estación 1 presta 1 bici por foto y la 2 la recibe.
    data = []
    for i in range(24 * 12 + 1):
        data += [obs(at(5 * i), 1, 300 - i), obs(at(5 * i), 2, i)]
    activity = build_activity(data)
    assert activity["observedDays"] == 1.0
    assert activity["fleet"] == 300
    assert activity["departuresPerDay"] == 288
    one, two = activity["stations"]["1"], activity["stations"]["2"]
    assert (one["departures"], one["arrivals"]) == (288, 0)
    assert (two["departures"], two["arrivals"]) == (0, 288)
    # Una bici por foto: la 1 pierde 12 por hora y la 2 gana 12, a toda hora.
    assert one["net"]["habil"][12] == -12 and two["net"]["habil"][12] == 12
    # 6 fotos por franja de 30 minutos: 6 préstamos por franja.
    assert activity["typical"]["habil"]["departures"][24] == 6


def test_los_huecos_no_cuentan_como_tiempo_observado():
    data = [obs(at(0), 1, 10), obs(at(5), 1, 9), obs(at(60), 1, 2), obs(at(65), 1, 1)]
    activity = build_activity(data)
    # Dos pares de 5 minutos observados; el salto de 7 bicis en el hueco no se cuenta.
    assert activity["observedDays"] == round(10 / 1440, 2)
    assert activity["stations"]["1"]["departures"] == round(2 / (10 / 1440), 1)


def test_bicis_en_la_calle_contra_la_flota():
    data = [obs(at(0), 1, 10), obs(at(5), 1, 8), obs(at(10), 1, 7)]
    typical = build_activity(data)["typical"]["habil"]
    # 12:00 ART es la franja 24: en la calle 0, 2 y 3.
    assert typical["inUse"][24] == round(5 / 3)
    assert typical["inUse"][23] is None


def test_solo_la_ultima_semana_y_feriados_como_domingo():
    old = T0 - timedelta(days=8)
    data = [obs(old, 1, 50), obs(at(0), 1, 10), obs(at(5), 1, 9)]
    activity = build_activity(data, holidays={date(2026, 12, 14)})
    assert activity["fleet"] == 10
    assert activity["days"] == {"habil": 0, "sabado": 0, "domingo": 1}
    assert "habil" not in activity["typical"]


def test_sin_datos():
    activity = build_activity([])
    assert activity["fleet"] == 0 and activity["stations"] == {} and activity["typical"] == {}


def test_balance_por_hora_sin_datos_queda_vacio():
    data = [obs(at(0), 1, 10), obs(at(5), 1, 8), obs(at(10), 1, 9)]
    net = build_activity(data)["stations"]["1"]["net"]["habil"]
    # 10 minutos observados a las 12 h ART: −1 bici neta, −6 por hora; las demás horas sin datos.
    assert net[12] == -6
    assert net[11] is None and set(net) - {-6} == {None}
