import json
import math
from datetime import UTC, datetime, timedelta

import pytest

from mibici.forecast import Snapshots, State
from mibici.model import (
    FEATURES,
    Tree,
    Trees,
    features,
    forecast_now,
    predict_state,
    typical_by_day,
    typical_from_profiles,
    useful_horizons,
    write_forecast,
)
from mibici.store import STATUS_COLUMNS

# Lunes 14/12/2026 12:00 ART.
T0 = datetime(2026, 12, 14, 15, 0, tzinfo=UTC)


def at(minutes: int) -> datetime:
    return T0 + timedelta(minutes=minutes)


def stump(feature: int, threshold: float, left: float, right: float, **kw) -> Tree:
    return Tree(
        feature=[feature],
        threshold=[threshold],
        default_left=[kw.get("default_left", True)],
        missing=[kw.get("missing", "None")],
        left=[~0],
        right=[~1],
        leaves=[left, right],
    )


def test_arbol_va_a_la_izquierda_si_es_menor_o_igual():
    tree = stump(1, 5.0, -1.0, 2.0)
    assert tree.predict([0, 5.0]) == -1.0
    assert tree.predict([0, 5.5]) == 2.0


def test_arbol_con_valores_faltantes():
    # "NaN": el vacío va para el lado por defecto; "None": el vacío cuenta como 0.
    assert stump(0, 1.0, -1.0, 2.0, missing="NaN", default_left=False).predict([math.nan]) == 2.0
    assert stump(0, -1.0, -1.0, 2.0, missing="None").predict([math.nan]) == 2.0
    assert stump(0, 1.0, -1.0, 2.0, missing="Zero", default_left=False).predict([0.0]) == 2.0


def test_arbol_de_una_hoja_y_suma_de_arboles():
    leaf = Tree([], [], [], [], [], [], [0.5])
    model = Trees([leaf, stump(0, 1.0, 1.0, -1.0)], list(FEATURES))
    assert model.predict([0.0] * len(FEATURES)) == 1.5


def test_rechaza_un_modelo_con_otras_variables():
    with pytest.raises(ValueError):
        Trees([], ["otra"])


def test_pronostico_dentro_de_lo_posible():
    model = Trees([Tree([], [], [], [], [], [], [5.0])], list(FEATURES))
    # 8 bicis + 5 previstas no entra en una estación con 10 en uso: queda llena.
    assert predict_state(model, [0.0] * len(FEATURES), State(8, 2, True, True)) == (10.0, 0.0)


def test_variables():
    typical = {(1, "habil", 24): 4.0, (1, "habil", 25): 7.0}
    row = features(
        1,
        T0,
        State(5, 15, True, True),
        timedelta(minutes=30),
        typical,
        before15=State(3, 17, True, True),
    )
    values = dict(zip(FEATURES, row, strict=True))
    assert values["horizonte"] == 30 and values["proporcion"] == 0.25
    assert values["cambio15"] == 2 and math.isnan(values["cambio30"])
    assert values["minuto"] == 12 * 60 and values["tipo_dia"] == 0
    assert (values["tipico_ahora"], values["tipico_despues"]) == (4.0, 7.0)
    assert (values["tipico_cambio"], values["tipico_falta"]) == (3.0, 2.0)


def test_dia_tipico_sin_el_propio_dia():
    # Mismo horario dos lunes seguidos: el típico de cada uno sale del otro.
    times = [T0, T0 + timedelta(days=7)]
    history = Snapshots(times, [{1: State(2, 8, True, True)}, {1: State(6, 4, True, True)}])
    tables = typical_by_day(history)
    assert tables[T0.date()][(1, "habil", 24)] == 6
    assert tables[times[1].date()][(1, "habil", 24)] == 2


def test_dia_tipico_desde_los_perfiles():
    profiles = {"stations": {"3": {"sabado": {"bikes": [1.5, None]}}}}
    assert typical_from_profiles(profiles) == {(3, "sabado", 0): 1.5}


def test_pronostico_de_cada_estacion_funcionando():
    model = Trees([Tree([], [], [], [], [], [], [1.0])], list(FEATURES))
    history = Snapshots(
        [at(0), at(5)],
        [
            {1: State(2, 8, True, True), 2: State(0, 0, False, False)},
            {1: State(3, 7, True, True), 2: State(0, 0, False, False)},
        ],
    )
    report = forecast_now(model, history, {})
    assert report["observedAt"] == "2026-12-14T15:05:00Z"
    assert report["stations"] == {"1": [[4.0, 6.0]] * 3}


def test_horizontes_donde_el_modelo_sirve():
    rows = [
        {"model": m, "horizonMinutes": h, "target": "bikes", "mae": mae}
        for m, h, mae in [
            ("persistencia", 15, 0.5),
            ("modelo", 15, 0.6),
            ("persistencia", 30, 0.9),
            ("modelo", 30, 0.8),
        ]
    ]
    assert useful_horizons({"results": rows}) == {"15": False, "30": True, "60": False}
    assert useful_horizons(None) == {"15": False, "30": False, "60": False}


def test_escribe_el_pronostico_si_hay_modelo(tmp_path):
    assert write_forecast(tmp_path) is None
    day = tmp_path / "status" / "2026" / "12" / "2026-12-14.csv"
    day.parent.mkdir(parents=True)
    rows = [",".join(STATUS_COLUMNS)]
    for minute in range(0, 60, 5):
        rows.append(f"2026-12-14T15:{minute:02d}:00Z,1,{minute // 5},10,0,0,1,1")
    day.write_text("\n".join(rows) + "\n")
    derived = tmp_path / "derived"
    derived.mkdir()
    model = {"features": list(FEATURES), "trees": [Tree([], [], [], [], [], [], [0.0]).__dict__]}
    (derived / "model.json").write_text(json.dumps(model))
    (derived / "profiles.json").write_text(json.dumps({"stations": {}}))
    report = write_forecast(tmp_path)
    assert report["stations"] == {"1": [[11.0, 10.0]] * 3}
    assert (
        json.loads((derived / "forecast.json").read_text())["observedAt"] == "2026-12-14T15:55:00Z"
    )


def test_reentrena_una_vez_por_dia_a_las_4(tmp_path):
    from mibici.model import training_due

    assert training_due(tmp_path, T0)  # sin modelo, ya
    (tmp_path / "derived").mkdir(exist_ok=True)
    # Modelo del lunes 14 a las 4:30 ART.
    (tmp_path / "derived" / "model.json").write_text('{"generatedAt": "2026-12-14T07:30:00Z"}')
    assert not training_due(tmp_path, T0)  # lunes al mediodía
    assert not training_due(tmp_path, datetime(2026, 12, 15, 6, 0, tzinfo=UTC))  # martes 3 ART
    assert training_due(tmp_path, datetime(2026, 12, 15, 7, 5, tzinfo=UTC))  # martes 4:05 ART
