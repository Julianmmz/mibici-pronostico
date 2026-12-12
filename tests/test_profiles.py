from datetime import UTC, date, datetime

from mibici.history import Observation
from mibici.profiles import BUCKETS, bucket, build_profiles, day_type


def obs(stamp: str, station_id: int, bikes: int, docks: int = 10, renting: bool = True):
    return Observation(stamp, station_id, bikes, docks, 0, 0, renting, True)


def test_tipo_de_dia_en_hora_argentina():
    # Sábado 12/12/2026 a las 02:00 UTC todavía es viernes 23:00 en Argentina.
    assert day_type(datetime(2026, 12, 12, 2, tzinfo=UTC)) == "habil"
    assert day_type(datetime(2026, 12, 12, 15, tzinfo=UTC)) == "sabado"
    assert day_type(datetime(2026, 12, 13, 15, tzinfo=UTC)) == "domingo"


def test_feriado_cuenta_como_domingo():
    navidad = {date(2026, 12, 25)}
    # Viernes 25/12/2026 a las 15:00 ART.
    assert day_type(datetime(2026, 12, 25, 18, tzinfo=UTC), navidad) == "domingo"
    assert day_type(datetime(2026, 12, 25, 18, tzinfo=UTC)) == "habil"
    # 02:00 UTC del 26/12 todavía es 25/12 en Argentina: sigue siendo feriado.
    assert day_type(datetime(2026, 12, 26, 2, tzinfo=UTC), navidad) == "domingo"


def test_los_feriados_se_suman_al_perfil_del_domingo():
    profiles = build_profiles(
        [obs("2026-12-25T18:00:00Z", 1, 3), obs("2026-12-27T18:00:00Z", 1, 5)],
        holidays={date(2026, 12, 25)},
    )
    assert profiles["days"] == {"habil": 0, "sabado": 0, "domingo": 2}
    assert profiles["stations"]["1"]["domingo"]["bikes"][30] == 4.0


def test_franja_de_30_minutos_en_hora_argentina():
    # 11:45 UTC = 08:45 ART -> franja 17 (08:30-09:00).
    assert bucket(datetime(2026, 12, 14, 11, 45, tzinfo=UTC)) == 17


def test_promedios_y_proporciones_por_franja():
    profiles = build_profiles(
        [
            # Lunes 14/12, 08:30-09:00 ART: una vez sin bicis, otra con 4.
            obs("2026-12-14T11:35:00Z", 1, 0, docks=20),
            obs("2026-12-14T11:40:00Z", 1, 4, docks=16),
            # Sábado: solo una observación.
            obs("2026-12-12T15:00:00Z", 1, 7),
        ]
    )
    habil = profiles["stations"]["1"]["habil"]
    assert len(habil["bikes"]) == BUCKETS
    assert habil["bikes"][17] == 2.0
    assert habil["docks"][17] == 18.0
    assert habil["empty"][17] == 0.5
    assert habil["full"][17] == 0.0
    assert habil["bikes"][0] is None
    assert "domingo" not in profiles["stations"]["1"]
    assert profiles["days"] == {"habil": 1, "sabado": 1, "domingo": 0}
    assert profiles["from"] == "2026-12-12" and profiles["to"] == "2026-12-14"


def test_estacion_fuera_de_servicio_no_cuenta_como_vacia():
    profiles = build_profiles([obs("2026-12-14T11:35:00Z", 1, 0, renting=False)])
    assert profiles["stations"]["1"]["habil"]["empty"][17] == 0.0


def test_sin_datos():
    profiles = build_profiles([])
    assert profiles["stations"] == {}
    assert profiles["from"] is None
