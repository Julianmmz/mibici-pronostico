"""Evaluación de los métodos de pronóstico con validación temporal.

Se ajusta cada método solo con el pasado (antes del corte) y se lo mide sobre lo que vino después:
en cada foto del período de prueba, para cada estación funcionando, se pronostica el estado a 15, 30
y 60 minutos y se compara con lo que realmente pasó. Nunca se usa el futuro para entrenar.

Métricas, para bicis (retirar) y anclajes libres (dejar):
- `mae`: error absoluto medio, en bicis o anclajes.
- `rmse`: raíz del error cuadrático medio (castiga más los errores grandes).
- `accuracy`: aciertos en "¿va a haber al menos una?".
- `emptyRecall`: de las veces que no hubo ninguna, en cuántas el pronóstico lo anticipó.
- `emptyPrecision`: de las veces que el pronóstico dijo "ninguna", en cuántas fue cierto.

Uso: python -m mibici.evaluate [--dias-prueba 7] [--datos carpeta]
Escribe `data/derived/evaluation.json` e imprime una tabla.
"""

from __future__ import annotations

import json
import math
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from pathlib import Path

from .feriados import load_holidays
from .forecast import Forecaster, Snapshots, baselines
from .profiles import load_observations
from .store import ARGENTINA

HORIZONS = (timedelta(minutes=15), timedelta(minutes=30), timedelta(minutes=60))
TARGETS = ("bikes", "docks")


@dataclass
class Metrics:
    n: int = 0
    abs_error: float = 0.0
    sq_error: float = 0.0
    hits: int = 0  # acierto en "¿al menos una?"
    empty: int = 0  # veces que no hubo ninguna
    predicted_empty: int = 0  # veces que el pronóstico dijo "ninguna"
    caught: int = 0  # "ninguna" pronosticada y real

    def add(self, predicted: float, actual: int) -> None:
        error = predicted - actual
        self.n += 1
        self.abs_error += abs(error)
        self.sq_error += error * error
        # Para una respuesta de sí o no, el pronóstico se redondea: 0,4 bicis es "ninguna".
        says_none = predicted < 0.5
        is_none = actual == 0
        self.hits += says_none == is_none
        self.empty += is_none
        self.predicted_empty += says_none
        self.caught += says_none and is_none

    def summary(self) -> dict:
        def ratio(a: int, b: int) -> float | None:
            return round(a / b, 3) if b else None

        return {
            "n": self.n,
            "mae": round(self.abs_error / self.n, 3) if self.n else None,
            "rmse": round(math.sqrt(self.sq_error / self.n), 3) if self.n else None,
            "accuracy": ratio(self.hits, self.n),
            "emptyRecall": ratio(self.caught, self.empty),
            "emptyPrecision": ratio(self.caught, self.predicted_empty),
            "emptyShare": ratio(self.empty, self.n),
        }


def split_point(snapshots: Snapshots, test_days: int) -> datetime:
    """Inicio del período de prueba.

    Con historial suficiente, son los últimos `test_days` días completos (cortando a la medianoche
    argentina, para que la prueba tenga días enteros). Con poco historial, el último 25 % del
    tiempo.
    """
    first, last = snapshots.times[0], snapshots.times[-1]
    if last - first >= timedelta(days=2 * test_days):
        last_day = last.astimezone(ARGENTINA).date()
        start = datetime.combine(last_day - timedelta(days=test_days - 1), time(), ARGENTINA)
        return start.astimezone(UTC)
    return first + (last - first) * 0.75


def evaluate(
    models: Sequence[Forecaster],
    snapshots: Snapshots,
    cutoff: datetime,
    horizons: Sequence[timedelta] = HORIZONS,
) -> dict:
    train = snapshots.between(end=cutoff)
    test = snapshots.between(start=cutoff)
    for model in models:
        model.fit(train)

    metrics = {
        (model.name, horizon, target): Metrics()
        for model in models
        for horizon in horizons
        for target in TARGETS
    }
    for now, states in zip(test.times, test.states, strict=True):
        for horizon in horizons:
            future = snapshots.at(now + horizon)
            if future is None:  # hueco en los datos o fin del historial
                continue
            for station_id, current in states.items():
                actual = future.get(station_id)
                # Solo estaciones funcionando en los dos momentos (fuera de servicio es otro tema).
                if not current.active or actual is None or not actual.active:
                    continue
                for model in models:
                    bikes, docks = model.predict(
                        station_id, now, current, horizon, history=snapshots
                    )
                    metrics[(model.name, horizon, "bikes")].add(bikes, actual.bikes)
                    metrics[(model.name, horizon, "docks")].add(docks, actual.docks)

    def stamp(moment: datetime) -> str:
        return moment.strftime("%Y-%m-%dT%H:%M:%SZ")

    return {
        "generatedAt": stamp(datetime.now(UTC)),
        "train": {
            "from": stamp(train.times[0]),
            "to": stamp(train.times[-1]),
            "snapshots": len(train),
        }
        if len(train)
        else None,
        "test": {"from": stamp(test.times[0]), "to": stamp(test.times[-1]), "snapshots": len(test)}
        if len(test)
        else None,
        "results": [
            {
                "model": model.name,
                "horizonMinutes": int(horizon.total_seconds() // 60),
                "target": target,
                **metrics[(model.name, horizon, target)].summary(),
            }
            for model in models
            for horizon in horizons
            for target in TARGETS
        ],
    }


def format_table(report: dict) -> str:
    def cell(value: float | None, pct: bool = False) -> str:
        if value is None:
            return "—"
        return f"{value:.0%}" if pct else f"{value:.2f}"

    lines = []
    for target, label in (("bikes", "bicis (retirar)"), ("docks", "anclajes libres (dejar)")):
        lines.append(f"\n{label}")
        lines.append(
            f"{'horizonte':>10}  {'método':<17} {'MAE':>5} {'RMSE':>5} {'acierto ≥1':>10} "
            f"{'vacías anticipadas':>18} {'n':>8}"
        )
        for row in report["results"]:
            if row["target"] != target:
                continue
            lines.append(
                f"{row['horizonMinutes']:>6} min  {row['model']:<17} {cell(row['mae']):>5} "
                f"{cell(row['rmse']):>5} {cell(row['accuracy'], True):>10} "
                f"{cell(row['emptyRecall'], True):>18} {row['n']:>8}"
            )
    return "\n".join(lines)


def write_evaluation(data_dir: Path, test_days: int = 7) -> dict | None:
    """Evalúa los métodos de referencia con todo el historial. None si todavía no alcanza."""
    snapshots = Snapshots.from_observations(load_observations(data_dir))
    if len(snapshots) < 2:
        return None
    report = evaluate(
        baselines(load_holidays(data_dir)), snapshots, split_point(snapshots, test_days)
    )
    report["testDays"] = test_days
    out = data_dir / "derived" / "evaluation.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n")
    return report


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    test_days = 7
    if "--datos" in args:
        data_dir = Path(args[args.index("--datos") + 1])
    if "--dias-prueba" in args:
        test_days = int(args[args.index("--dias-prueba") + 1])

    report = write_evaluation(data_dir, test_days)
    if report is None:
        sys.exit("No hay historial suficiente para evaluar.")
    for label, part in (("Entrenamiento", report["train"]), ("Prueba", report["test"])):
        part = part or {}
        span = f"{part.get('from')} → {part.get('to')}"
        print(f"{label + ':':<15}{span} ({part.get('snapshots', 0)} fotos)")
    print(format_table(report))


if __name__ == "__main__":
    main()
