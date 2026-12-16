"""Modelo de pronóstico: variables, árboles y pronóstico del momento. Solo biblioteca estándar.

El modelo es un gradient boosting (LightGBM) que se entrena una vez por día con `mibici.train` (que
sí necesita dependencias) y se guarda como árboles en `data/derived/model.json`. Pronosticar es
recorrer esos árboles, así que la recolección lo hace cada 5 minutos sin instalar nada y escribe
`data/derived/forecast.json`.

Qué predice: cuántas bicis más (o menos) va a tener una estación dentro de 15, 30 o 60 minutos. Los
anclajes libres salen de lo que la estación tiene en uso ahora menos las bicis previstas.

Variables (las mismas al entrenar y al pronosticar):
- horizonte, bicis y anclajes libres ahora, proporción de bicis;
- cuánto cambió en los últimos 15 y 30 minutos (vacío si no se sabe);
- minuto del día y tipo de día (hábil, sábado, domingo o feriado);
- día típico de la estación ahora y a la hora pronosticada, su diferencia y cuánto falta para
  llegar.
"""

from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from collections.abc import Container, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .feriados import load_holidays
from .forecast import Snapshots, State
from .history import expand_day
from .profiles import BUCKET_MINUTES, DAY_TYPES, bucket, day_type
from .store import ARGENTINA

HORIZONS = (timedelta(minutes=15), timedelta(minutes=30), timedelta(minutes=60))
FEATURES = (
    "horizonte",
    "bicis",
    "anclajes",
    "proporcion",
    "cambio15",
    "cambio30",
    "minuto",
    "tipo_dia",
    "tipico_ahora",
    "tipico_despues",
    "tipico_cambio",
    "tipico_falta",
)
NAN = float("nan")

# (estación, tipo de día, franja) -> bicis promedio
Typical = Mapping[tuple[int, str, int], float]


def typical_from_snapshots(history: Snapshots, holidays: Container[date] = ()) -> dict:
    """Bicis promedio por estación, tipo de día y franja: lo mismo que `profiles.json`."""
    sums: dict[tuple[int, str, int], list[float]] = defaultdict(lambda: [0.0, 0])
    for moment, states in zip(history.times, history.states, strict=True):
        kind, slot = day_type(moment, holidays), bucket(moment)
        for station_id, state in states.items():
            acc = sums[(station_id, kind, slot)]
            acc[0] += state.bikes
            acc[1] += 1
    return {key: total / n for key, (total, n) in sums.items()}


def typical_by_day(history: Snapshots, holidays: Container[date] = ()) -> dict[date, dict]:
    """Para cada día del historial, el día típico calculado con todos los demás días.

    Al entrenar, la variable "día típico" no puede incluir el mismo día que se quiere predecir: con
    pocos días el promedio casi es la respuesta, el modelo aprende a copiarlo y en días nuevos
    falla.
    """
    per_day: dict[date, dict[tuple[int, str, int], list[float]]] = defaultdict(
        lambda: defaultdict(lambda: [0.0, 0])
    )
    for moment, states in zip(history.times, history.states, strict=True):
        day = moment.astimezone(ARGENTINA).date()
        kind, slot = day_type(moment, holidays), bucket(moment)
        sums = per_day[day]
        for station_id, state in states.items():
            acc = sums[(station_id, kind, slot)]
            acc[0] += state.bikes
            acc[1] += 1
    totals: dict[tuple[int, str, int], list[float]] = defaultdict(lambda: [0.0, 0])
    for sums in per_day.values():
        for key, (total, n) in sums.items():
            totals[key][0] += total
            totals[key][1] += n
    tables = {}
    for day, sums in per_day.items():
        table = {}
        for key, (total, n) in totals.items():
            own_total, own_n = sums.get(key, (0.0, 0))
            if n - own_n > 0:
                table[key] = (total - own_total) / (n - own_n)
        tables[day] = table
    return tables


def typical_from_profiles(profiles: dict) -> dict:
    """La misma tabla, leída de `profiles.json` (la que se usa al pronosticar)."""
    table = {}
    for station_id, per_type in profiles.get("stations", {}).items():
        for kind, profile in per_type.items():
            for slot, value in enumerate(profile["bikes"]):
                if value is not None:
                    table[(int(station_id), kind, slot)] = value
    return table


def features(
    station_id: int,
    now: datetime,
    current: State,
    horizon: timedelta,
    typical: Typical,
    holidays: Container[date] = (),
    before15: State | None = None,
    before30: State | None = None,
) -> list[float]:
    target = now + horizon
    kind = day_type(now, holidays)
    total = current.bikes + current.docks
    local = now.astimezone(ARGENTINA)
    now_typical = typical.get((station_id, kind, bucket(now)))
    later_typical = typical.get((station_id, day_type(target, holidays), bucket(target)))

    def diff(a: float | None, b: float | None) -> float:
        return NAN if a is None or b is None else a - b

    return [
        horizon.total_seconds() / 60,
        current.bikes,
        current.docks,
        current.bikes / total if total else NAN,
        diff(current.bikes, before15.bikes if before15 else None),
        diff(current.bikes, before30.bikes if before30 else None),
        local.hour * 60 + local.minute,
        DAY_TYPES.index(kind),
        NAN if now_typical is None else now_typical,
        NAN if later_typical is None else later_typical,
        diff(later_typical, now_typical),
        diff(later_typical, current.bikes),
    ]


@dataclass
class Tree:
    """Un árbol de LightGBM aplanado. Un hijo negativo es una hoja: ~hijo es su índice."""

    feature: list[int]
    threshold: list[float]
    default_left: list[bool]
    missing: list[str]  # "None" (vacío cuenta como 0), "Zero" o "NaN"
    left: list[int]
    right: list[int]
    leaves: list[float]

    def predict(self, row: list[float]) -> float:
        if not self.feature:  # árbol de una sola hoja
            return self.leaves[0]
        node = 0
        while node >= 0:
            value = row[self.feature[node]]
            missing = self.missing[node]
            if math.isnan(value) and missing != "NaN":
                value = 0.0
            if (missing == "NaN" and math.isnan(value)) or (missing == "Zero" and value == 0.0):
                go_left = self.default_left[node]
            else:
                go_left = value <= self.threshold[node]
            node = self.left[node] if go_left else self.right[node]
        return self.leaves[~node]


class Trees:
    """El modelo guardado en `model.json`: suma de las hojas de todos los árboles."""

    def __init__(self, trees: list[Tree], feature_names: list[str]) -> None:
        if tuple(feature_names) != FEATURES:
            raise ValueError("El modelo se entrenó con otras variables: hay que reentrenarlo")
        self.trees = trees

    @classmethod
    def from_json(cls, model: dict) -> Trees:
        return cls([Tree(**tree) for tree in model["trees"]], model["features"])

    def predict(self, row: list[float]) -> float:
        return sum(tree.predict(row) for tree in self.trees)


def predict_state(model: Trees, row: list[float], current: State) -> tuple[float, float]:
    """(bicis, anclajes libres) previstos: ahora + el cambio del modelo, dentro de lo posible."""
    total = current.bikes + current.docks
    bikes = min(max(current.bikes + model.predict(row), 0.0), float(total))
    return bikes, total - bikes


class GradientBoosting:
    """El modelo como `Forecaster`, para evaluarlo igual que los métodos de referencia.

    `fit` no entrena (eso lo hace `mibici.train` con LightGBM): calcula el día típico con el período
    de entrenamiento, para que las variables no miren el futuro.
    """

    name = "modelo"

    def __init__(self, model: Trees, holidays: Container[date] = ()) -> None:
        self.model = model
        self.holidays = holidays
        self.typical: dict = {}

    def fit(self, history: Snapshots) -> None:
        self.typical = typical_from_snapshots(history, self.holidays)

    def predict(
        self,
        station_id: int,
        now: datetime,
        current: State,
        horizon: timedelta,
        *,
        history: Snapshots | None = None,
    ) -> tuple[float, float]:
        before15, before30 = recent(history, station_id, now)
        row = features(
            station_id, now, current, horizon, self.typical, self.holidays, before15, before30
        )
        return predict_state(self.model, row, current)


def recent(
    history: Snapshots | None, station_id: int, now: datetime
) -> tuple[State | None, State | None]:
    """Estado de la estación hace 15 y 30 minutos, si se conoce."""
    if history is None:
        return None, None
    states = [history.at(now - timedelta(minutes=m)) for m in (15, 30)]
    return tuple(s.get(station_id) if s else None for s in states)  # type: ignore[return-value]


def forecast_now(
    model: Trees,
    history: Snapshots,
    typical: Typical,
    holidays: Container[date] = (),
) -> dict:
    """Pronóstico para cada estación funcionando, desde la última foto del historial."""
    now = history.times[-1]
    states = history.states[-1]
    stations = {}
    for station_id, current in sorted(states.items()):
        if not current.active:
            continue
        before15, before30 = recent(history, station_id, now)
        values = []
        for horizon in HORIZONS:
            row = features(station_id, now, current, horizon, typical, holidays, before15, before30)
            bikes, docks = predict_state(model, row, current)
            values.append([round(bikes, 1), round(docks, 1)])
        stations[str(station_id)] = values
    return {
        "generatedAt": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "observedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "horizonsMinutes": [int(h.total_seconds() // 60) for h in HORIZONS],
        "bucketMinutes": BUCKET_MINUTES,
        # Por estación: [[bicis, anclajes] a 15 min, a 30 min, a 60 min]
        "stations": stations,
    }


def useful_horizons(evaluation: dict | None) -> dict[str, bool]:
    """Para cada horizonte, si el modelo tuvo menos error en bicis que la persistencia al evaluarlo.

    La web muestra el pronóstico solo donde sirve: si no le gana a "va a estar igual que ahora", es
    mejor mostrar el estado actual.
    """
    mae: dict[tuple[str, int], float] = {}
    for row in (evaluation or {}).get("results", []):
        if row["target"] == "bikes" and row["mae"] is not None:
            mae[(row["model"], row["horizonMinutes"])] = row["mae"]
    result = {}
    for horizon in HORIZONS:
        minutes = int(horizon.total_seconds() // 60)
        model, baseline = mae.get(("modelo", minutes)), mae.get(("persistencia", minutes))
        result[str(minutes)] = model is not None and baseline is not None and model < baseline
    return result


def write_forecast(data_dir: Path) -> dict | None:
    """Pronóstico desde la última observación, si hay modelo. Lo llama la recolección cada vez."""
    try:
        saved = json.loads((data_dir / "derived" / "model.json").read_text())
        model = Trees.from_json(saved)
        profiles = json.loads((data_dir / "derived" / "profiles.json").read_text())
    except (OSError, ValueError, KeyError):
        return None
    # Los dos últimos días alcanzan para ver cómo venía cada estación (también cerca de medianoche).
    paths = sorted((data_dir / "status").glob("*/*/*.csv"))[-2:]
    history = Snapshots.from_observations(obs for path in paths for obs in expand_day(path))
    if not len(history):
        return None
    report = forecast_now(model, history, typical_from_profiles(profiles), load_holidays(data_dir))
    report["modelGeneratedAt"] = saved.get("generatedAt")
    report["useful"] = useful_horizons(saved.get("evaluation"))
    out = data_dir / "derived" / "forecast.json"
    out.write_text(json.dumps(report, separators=(",", ":"), ensure_ascii=False) + "\n")
    return report


TRAIN_HOUR = 4  # hora argentina: poco movimiento, y el día anterior ya está completo


def training_due(data_dir: Path, now: datetime) -> bool:
    """Si toca reentrenar: no hay modelo, o es de otro día y ya son las 4 de la mañana."""
    try:
        stamp = json.loads((data_dir / "derived" / "model.json").read_text())["generatedAt"]
        generated = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
    except (OSError, ValueError, KeyError, TypeError):
        return True
    local = now.astimezone(ARGENTINA)
    return local.hour >= TRAIN_HOUR and generated.astimezone(ARGENTINA).date() < local.date()


def main() -> None:
    """Escribe el pronóstico. Con `--vencido`, sale con 0 si toca reentrenar (para el workflow)."""
    data_dir = Path(__file__).resolve().parents[2] / "data"
    if "--vencido" in sys.argv:
        sys.exit(0 if training_due(data_dir, datetime.now(UTC)) else 1)
    report = write_forecast(data_dir)
    print("Sin modelo todavía" if report is None else f"Pronóstico desde {report['observedAt']}")


if __name__ == "__main__":
    main()
