from datetime import UTC, datetime, timedelta

from test_forecast import T0, alternating

from mibici.evaluate import Metrics, evaluate, split_point
from mibici.forecast import Persistence, Snapshots, State, TypicalDay, TypicalTrend


def result(report: dict, model: str, minutes: int, target: str = "bikes") -> dict:
    return next(
        r
        for r in report["results"]
        if r["model"] == model and r["horizonMinutes"] == minutes and r["target"] == target
    )


def test_metricas():
    m = Metrics()
    m.add(0.4, 0)  # dijo "ninguna" y no hubo: acierto y vacía anticipada
    m.add(2.0, 0)  # no la anticipó
    m.add(0.0, 3)  # falsa alarma
    s = m.summary()
    assert s["n"] == 3
    assert s["mae"] == round((0.4 + 2 + 3) / 3, 3)
    assert s["accuracy"] == round(1 / 3, 3)
    assert s["emptyRecall"] == 0.5
    assert s["emptyPrecision"] == 0.5
    assert Metrics().summary()["mae"] is None


def test_corte_en_dias_completos_o_ultimo_cuarto():
    long = alternating(20)
    cutoff = split_point(long, 7)
    assert cutoff.astimezone(UTC).hour == 3  # medianoche argentina
    assert long.times[-1] - cutoff < timedelta(days=7)
    assert long.times[-1] - cutoff > timedelta(days=6)

    short = alternating(2)
    span = short.times[-1] - short.times[0]
    assert split_point(short, 7) == short.times[0] + span * 0.75


def test_evaluacion_temporal_con_patron_conocido():
    snaps = alternating(14)
    report = evaluate([Persistence(), TypicalDay(), TypicalTrend()], snaps, split_point(snaps, 3))
    # Cada media hora la estación cambia entre 0 y 10: a 30 minutos la persistencia siempre le
    # erra por 10 y a 60 siempre acierta; el día típico aprende el patrón y acierta siempre.
    assert result(report, "persistencia", 30)["mae"] == 10.0
    assert result(report, "persistencia", 30)["emptyRecall"] == 0.0
    assert result(report, "persistencia", 60)["mae"] == 0.0
    for minutes in (15, 30, 60):
        assert result(report, "día típico", minutes)["mae"] == 0.0
        assert result(report, "día típico", minutes)["emptyRecall"] == 1.0
    assert result(report, "persistencia", 30, "docks")["mae"] == 10.0
    # La prueba no se mezcla con el entrenamiento.
    assert report["train"]["to"] < report["test"]["from"]


def test_huecos_y_estaciones_fuera_de_servicio_no_se_evaluan():
    snaps = alternating(4)
    cutoff = split_point(snaps, 1)
    full = evaluate([Persistence()], snaps, cutoff)

    # Un hueco de 2 horas en la prueba: esos momentos no tienen con qué compararse.
    gap_start = cutoff + timedelta(hours=5)
    keep = [
        i for i, t in enumerate(snaps.times) if not gap_start <= t < gap_start + timedelta(hours=2)
    ]
    with_gap = Snapshots([snaps.times[i] for i in keep], [snaps.states[i] for i in keep])
    gapped = evaluate([Persistence()], with_gap, cutoff)
    assert result(gapped, "persistencia", 15)["n"] < result(full, "persistencia", 15)["n"]

    # Una estación sin alquiler habilitado no cuenta.
    off = Snapshots(snaps.times, [{**s, 2: State(0, 20, False, True)} for s in snaps.states])
    report = evaluate([Persistence()], off, cutoff)
    assert result(report, "persistencia", 15)["n"] == result(full, "persistencia", 15)["n"]


def test_sin_datos_de_entrenamiento_no_falla():
    snaps = alternating(1)
    report = evaluate([TypicalDay()], snaps, T0 - timedelta(days=1))
    assert report["train"] is None
    assert result(report, "día típico", 15)["n"] > 0
    assert isinstance(
        datetime.fromisoformat(report["generatedAt"].replace("Z", "+00:00")), datetime
    )
