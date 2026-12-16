"""Entrena el modelo de pronóstico con LightGBM y lo compara con los métodos de referencia.

1. Validación temporal: entrena solo con el período de entrenamiento (antes del corte que usa
   `mibici.evaluate`) y mide el modelo y los métodos de referencia sobre el período de prueba.
2. Entrena de nuevo con todo el historial y guarda los árboles en `data/derived/model.json`, junto
   con la evaluación del paso 1. Ese es el modelo que usa la recolección para pronosticar.

Necesita el grupo de dependencias `modelo` (lightgbm, numpy); la recolección no.

Uso: uv run --group modelo python -m mibici.train [--datos carpeta] [--dias-prueba 7]
"""

from __future__ import annotations

import json
import sys
from collections.abc import Container
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import lightgbm as lgb
import numpy as np

from .evaluate import evaluate, format_table, split_point
from .feriados import load_holidays
from .forecast import Snapshots, State, baselines
from .model import (
    FEATURES,
    HORIZONS,
    Trees,
    features,
    recent,
    typical_by_day,
    typical_from_snapshots,
)
from .profiles import load_observations
from .store import ARGENTINA

# Una foto cada 10 minutos alcanza: las vecinas casi no agregan información y duplican el tiempo.
SAMPLE_EVERY = timedelta(minutes=10)
PARAMS = {
    # l1 (mediana): casi siempre el cambio real es 0, y la métrica principal es el error absoluto.
    "objective": "l1",
    "learning_rate": 0.05,
    "num_leaves": 15,
    "min_data_in_leaf": 200,
    "feature_fraction": 0.9,
    "bagging_fraction": 0.8,
    "bagging_freq": 1,
    "lambda_l2": 1.0,
    "verbose": -1,
    "seed": 7,
    "deterministic": True,
    "num_threads": 2,
}
ROUNDS = 200


def dataset(history: Snapshots, holidays: Container[date] = ()) -> tuple[np.ndarray, np.ndarray]:
    """Filas (variables) y objetivo (cambio de bicis) de cada foto, estación y horizonte.

    El día típico de cada fila sale de los demás días (ver `typical_by_day`).
    """
    typical_for = typical_by_day(history, holidays)
    rows: list[list[float]] = []
    target: list[float] = []
    last = None
    for now, states in zip(history.times, history.states, strict=True):
        if last is not None and now - last < SAMPLE_EVERY:
            continue
        last = now
        typical = typical_for[now.astimezone(ARGENTINA).date()]
        for horizon in HORIZONS:
            future = history.at(now + horizon)
            if future is None:
                continue
            for station_id, current in states.items():
                actual = future.get(station_id)
                if not current.active or actual is None or not actual.active:
                    continue
                before15, before30 = recent(history, station_id, now)
                rows.append(
                    features(
                        station_id, now, current, horizon, typical, holidays, before15, before30
                    )
                )
                target.append(actual.bikes - current.bikes)
    return np.array(rows, dtype=float).reshape(-1, len(FEATURES)), np.array(target, dtype=float)


def fit_booster(x: np.ndarray, y: np.ndarray) -> lgb.Booster:
    return lgb.train(PARAMS, lgb.Dataset(x, y, feature_name=list(FEATURES)), num_boost_round=ROUNDS)


class BatchedModel:
    """El modelo como `Forecaster` para la evaluación, con LightGBM de a una foto entera.

    Recorrer los árboles en Python estación por estación tardaría minutos con semanas de prueba:
    acá se arman las filas de todas las estaciones y horizontes de un momento y se predicen juntas.
    Da lo mismo que `model.Trees` (lo verifica `check_export`).
    """

    name = "modelo"

    def __init__(self, booster: lgb.Booster, holidays: Container[date] = ()) -> None:
        self.booster = booster
        self.holidays = holidays
        self.typical: dict = {}
        self.cache: dict[tuple[datetime, int, timedelta], float] = {}

    def fit(self, history: Snapshots) -> None:
        self.typical = typical_from_snapshots(history, self.holidays)
        self.cache = {}

    def _prepare(self, now: datetime, history: Snapshots) -> None:
        states = history.at(now) or {}
        keys, rows = [], []
        for station_id, current in states.items():
            before15, before30 = recent(history, station_id, now)
            for horizon in HORIZONS:
                keys.append((now, station_id, horizon))
                rows.append(
                    features(
                        station_id,
                        now,
                        current,
                        horizon,
                        self.typical,
                        self.holidays,
                        before15,
                        before30,
                    )
                )
        if rows:
            values = self.booster.predict(np.array(rows, dtype=float))
            self.cache.update(zip(keys, (float(v) for v in values), strict=True))

    def predict(
        self,
        station_id: int,
        now: datetime,
        current: State,
        horizon: timedelta,
        *,
        history: Snapshots | None = None,
    ) -> tuple[float, float]:
        key = (now, station_id, horizon)
        if key not in self.cache and history is not None:
            self._prepare(now, history)
        change = self.cache.get(key, 0.0)
        total = current.bikes + current.docks
        bikes = min(max(current.bikes + change, 0.0), float(total))
        return bikes, total - bikes


def check_export(booster: lgb.Booster, model: Trees, x: np.ndarray) -> float:
    """Diferencia máxima entre LightGBM y los árboles exportados (lo que usa la recolección)."""
    sample = x[:: max(1, len(x) // 2000)]
    expected = booster.predict(sample)
    return max(
        (abs(model.predict(list(row)) - e) for row, e in zip(sample, expected, strict=True)),
        default=0.0,
    )


def export(booster: lgb.Booster) -> dict:
    """Los árboles de LightGBM en el formato aplanado de `model.Tree`."""
    trees = []
    for info in booster.dump_model()["tree_info"]:
        tree = {
            "feature": [],
            "threshold": [],
            "default_left": [],
            "missing": [],
            "left": [],
            "right": [],
            "leaves": [],
        }

        def walk(node: dict, tree: dict = tree) -> int:
            if "leaf_value" in node:
                tree["leaves"].append(round(node["leaf_value"], 5))
                return ~(len(tree["leaves"]) - 1)
            index = len(tree["feature"])
            tree["feature"].append(node["split_feature"])
            tree["threshold"].append(float(node["threshold"]))  # sin redondear: se compara exacto
            tree["default_left"].append(bool(node["default_left"]))
            tree["missing"].append(node["missing_type"])
            tree["left"].append(0)
            tree["right"].append(0)
            tree["left"][index] = walk(node["left_child"])
            tree["right"][index] = walk(node["right_child"])
            return index

        walk(info["tree_structure"])
        trees.append(tree)
    return {"features": list(FEATURES), "trees": trees}


def run(data_dir: Path, test_days: int = 7) -> dict | None:
    holidays = load_holidays(data_dir)
    snapshots = Snapshots.from_observations(load_observations(data_dir))
    if len(snapshots) < 50:
        return None
    cutoff = split_point(snapshots, test_days)
    train_part = snapshots.between(end=cutoff)

    # 1. Validación temporal: el día típico y el modelo solo ven el período de entrenamiento.
    x, y = dataset(train_part, holidays)
    candidate = BatchedModel(fit_booster(x, y), holidays)
    report = evaluate([*baselines(holidays), candidate], snapshots, cutoff)
    report["trainRows"] = len(y)

    # 2. Modelo final con todo el historial.
    x, y = dataset(snapshots, holidays)
    booster = fit_booster(x, y)
    model = export(booster)
    # Los redondeos de la exportación no pueden cambiar el pronóstico.
    error = check_export(booster, Trees.from_json(model), x)
    if error > 0.01:
        raise RuntimeError(f"Los árboles exportados no coinciden con LightGBM (diferencia {error})")
    model["generatedAt"] = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    model["rows"] = len(y)
    model["from"] = report["train"]["from"] if report["train"] else None
    model["to"] = snapshots.times[-1].strftime("%Y-%m-%dT%H:%M:%SZ")
    model["importance"] = dict(
        zip(FEATURES, (round(float(v)) for v in booster.feature_importance("gain")), strict=True)
    )
    model["evaluation"] = report

    out = data_dir / "derived" / "model.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(model, separators=(",", ":"), ensure_ascii=False) + "\n")
    return model


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    test_days = 7
    if "--datos" in args:
        data_dir = Path(args[args.index("--datos") + 1])
    if "--dias-prueba" in args:
        test_days = int(args[args.index("--dias-prueba") + 1])
    model = run(data_dir, test_days)
    if model is None:
        print("Todavía no hay historial suficiente para entrenar")
        return
    report = model["evaluation"]
    print(f"Entrenamiento: {report['trainRows']} filas · modelo final: {model['rows']} filas")
    print(format_table(report))
    print("\nImportancia (ganancia):", model["importance"])


if __name__ == "__main__":
    main()
