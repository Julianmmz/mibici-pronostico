"""Base del pronóstico: el historial como "fotos" del sistema y los métodos de referencia.

Cualquier método de pronóstico (los de referencia de acá y, más adelante, el modelo) cumple la
interfaz `Forecaster`: se ajusta con el pasado y, dado el estado actual de una estación, dice
cuántas bicis y anclajes libres va a tener dentro de un rato. Así todos se evalúan igual.
"""

from __future__ import annotations

import bisect
from collections import defaultdict
from collections.abc import Container, Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Protocol

from .history import Observation
from .profiles import bucket, day_type

# Si entre una foto y el momento consultado pasó más que esto, no sabemos cómo estaba el sistema
# (el recolector se atrasó o se cortó) y ese momento no se usa.
MAX_AGE = timedelta(minutes=10)


@dataclass(frozen=True, slots=True)
class State:
    bikes: int
    docks: int
    renting: bool
    returning: bool

    @property
    def active(self) -> bool:
        return self.renting and self.returning


class Snapshots:
    """Estado de todas las estaciones en cada momento observado, en orden."""

    def __init__(self, times: list[datetime], states: list[dict[int, State]]) -> None:
        self.times = times
        self.states = states

    @classmethod
    def from_observations(cls, observations: Iterable[Observation]) -> Snapshots:
        by_time: dict[str, dict[int, State]] = defaultdict(dict)
        for obs in observations:
            by_time[obs.observed_at][obs.station_id] = State(
                obs.bikes, obs.docks, obs.renting, obs.returning
            )
        stamps = sorted(by_time)
        times = [datetime.strptime(s, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC) for s in stamps]
        return cls(times, [by_time[s] for s in stamps])

    def __len__(self) -> int:
        return len(self.times)

    def at(self, moment: datetime, max_age: timedelta = MAX_AGE) -> dict[int, State] | None:
        """Estado vigente en `moment`, o None si no se conoce.

        Se conoce si hay una foto justo en ese momento, o una anterior reciente y una posterior: sin
        la posterior (al final del historial) no sabemos si algo cambió después de la última foto.
        """
        i = bisect.bisect_right(self.times, moment) - 1
        if i < 0 or moment - self.times[i] > max_age:
            return None
        if self.times[i] != moment and i == len(self.times) - 1:
            return None
        return self.states[i]

    def between(self, start: datetime | None = None, end: datetime | None = None) -> Snapshots:
        """Fotos con start <= momento < end."""
        lo = 0 if start is None else bisect.bisect_left(self.times, start)
        hi = len(self.times) if end is None else bisect.bisect_left(self.times, end)
        return Snapshots(self.times[lo:hi], self.states[lo:hi])


class Forecaster(Protocol):
    name: str

    def fit(self, history: Snapshots) -> None: ...

    def predict(
        self,
        station_id: int,
        now: datetime,
        current: State,
        horizon: timedelta,
        *,
        history: Snapshots | None = None,
    ) -> tuple[float, float]:
        """(bicis, anclajes libres) previstos para `now + horizon`.

        `history` sirve para mirar cómo venía la estación (por ejemplo, hace 15 minutos). Puede
        tener fotos posteriores a `now` (en la evaluación es el historial completo): solo se
        consultan momentos anteriores o iguales a `now`.
        """
        ...


def _clip(value: float, current: State) -> float:
    # Bicis + anclajes libres no puede superar lo que la estación tiene en uso ahora.
    return min(max(value, 0.0), float(current.bikes + current.docks))


class Persistence:
    """Dentro de un rato va a estar igual que ahora. Difícil de superar a pocos minutos."""

    name = "persistencia"

    def fit(self, history: Snapshots) -> None:
        pass

    def predict(
        self,
        station_id: int,
        now: datetime,
        current: State,
        horizon: timedelta,
        *,
        history: Snapshots | None = None,
    ) -> tuple[float, float]:
        return float(current.bikes), float(current.docks)


class _TypicalDay:
    """Promedio de bicis y anclajes por estación, tipo de día y franja (lo mismo que el mapa)."""

    def __init__(self, holidays: Container[date] = ()) -> None:
        self.holidays = holidays
        self.means: dict[tuple[int, str, int], tuple[float, float]] = {}

    def fit(self, history: Snapshots) -> None:
        sums: dict[tuple[int, str, int], list[float]] = defaultdict(lambda: [0.0, 0.0, 0])
        for moment, states in zip(history.times, history.states, strict=True):
            kind, slot = day_type(moment, self.holidays), bucket(moment)
            for station_id, state in states.items():
                if not state.active:
                    continue
                acc = sums[(station_id, kind, slot)]
                acc[0] += state.bikes
                acc[1] += state.docks
                acc[2] += 1
        self.means = {key: (b / n, d / n) for key, (b, d, n) in sums.items()}

    def mean(self, station_id: int, moment: datetime) -> tuple[float, float] | None:
        return self.means.get((station_id, day_type(moment, self.holidays), bucket(moment)))


class TypicalDay(_TypicalDay):
    """Lo que suele haber a esa hora ese tipo de día. Sin ese dato, usa la persistencia."""

    name = "día típico"

    def predict(
        self,
        station_id: int,
        now: datetime,
        current: State,
        horizon: timedelta,
        *,
        history: Snapshots | None = None,
    ) -> tuple[float, float]:
        typical = self.mean(station_id, now + horizon)
        if typical is None:
            return float(current.bikes), float(current.docks)
        return _clip(typical[0], current), _clip(typical[1], current)


class TypicalTrend(_TypicalDay):
    """Lo de ahora más lo que suele cambiar de esta hora a esa. Sin ese dato, persistencia."""

    name = "tendencia típica"

    def predict(
        self,
        station_id: int,
        now: datetime,
        current: State,
        horizon: timedelta,
        *,
        history: Snapshots | None = None,
    ) -> tuple[float, float]:
        before = self.mean(station_id, now)
        after = self.mean(station_id, now + horizon)
        if before is None or after is None:
            return float(current.bikes), float(current.docks)
        bikes = current.bikes + after[0] - before[0]
        docks = current.docks + after[1] - before[1]
        return _clip(bikes, current), _clip(docks, current)


def baselines(holidays: Container[date] = ()) -> list[Forecaster]:
    return [Persistence(), TypicalDay(holidays), TypicalTrend(holidays)]
