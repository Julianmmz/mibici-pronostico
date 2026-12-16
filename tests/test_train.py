"""Entrenamiento con LightGBM: solo corre si están las dependencias del grupo `modelo`."""

from datetime import UTC, datetime, timedelta

import pytest

pytest.importorskip("lightgbm")

import numpy as np  # noqa: E402

from mibici import train  # noqa: E402
from mibici.forecast import Snapshots, State  # noqa: E402
from mibici.model import FEATURES, Trees  # noqa: E402

T0 = datetime(2026, 12, 14, 3, 0, tzinfo=UTC)


def history(days: int = 3) -> Snapshots:
    """Dos estaciones durante unos días, cada 5 minutos: una se vacía de a poco y otra se llena."""
    times, states = [], []
    for i in range(days * 288):
        moment = T0 + timedelta(minutes=5 * i)
        step = (i % 288) // 12
        times.append(moment)
        states.append(
            {1: State(20 - step % 20, step % 20, True, True), 2: State(step % 15, 15, True, True)}
        )
    return Snapshots(times, states)


def test_arboles_exportados_dan_lo_mismo_que_lightgbm():
    x, y = train.dataset(history())
    assert x.shape[1] == len(FEATURES) and len(x) == len(y) > 0
    booster = train.fit_booster(x, y)
    model = Trees.from_json(train.export(booster))
    assert train.check_export(booster, model, x) < 1e-4


def test_modelo_en_lote_igual_que_los_arboles():
    snapshots = history()
    x, y = train.dataset(snapshots)
    booster = train.fit_booster(x, y)
    batched = train.BatchedModel(booster)
    batched.fit(snapshots)
    now = snapshots.times[100]
    current = snapshots.states[100][1]
    bikes, docks = batched.predict(1, now, current, timedelta(minutes=30), history=snapshots)
    assert bikes + docks == current.bikes + current.docks
    assert np.isfinite(bikes)


def test_corre_y_guarda_el_modelo(tmp_path, monkeypatch):
    monkeypatch.setattr(train, "load_observations", lambda d: [])
    monkeypatch.setattr(train.Snapshots, "from_observations", classmethod(lambda c, o: history()))
    model = train.run(tmp_path, test_days=1)
    assert (tmp_path / "derived" / "model.json").exists()
    names = {row["model"] for row in model["evaluation"]["results"]}
    assert names == {"persistencia", "día típico", "tendencia típica", "modelo"}
