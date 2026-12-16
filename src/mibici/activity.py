"""Actividad del sistema estimada desde nuestras fotos del estado de las estaciones.

El feed no publica viajes ni ubicación de las bicis, pero entre dos fotos seguidas (cada ~5 minutos)
se ve cuántas bicis más o menos tiene cada estación: si bajó, se prestaron; si subió, volvieron.
Es un piso: un préstamo y una devolución en la misma estación entre dos fotos se cancelan.

- Un cambio de 6 bicis o más entre dos fotos se toma como reposición con camión y no se cuenta.
- Solo se usan pares de fotos separadas por 10 minutos o menos; los huecos no cuentan como tiempo
  observado, así que los promedios son por tiempo realmente observado.
- Balance por hora de cada estación: bicis que gana o pierde por hora observada, sin camión.
- Flota: el máximo de bicis en estaciones (habilitadas o no) de la ventana. Bicis "en la calle" =
  flota − bicis en estaciones (incluye las que están en el taller o en el camión).

Uso: python -m mibici.activity [carpeta_de_datos]
Escribe `data/derived/activity.json` con los últimos 7 días.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from collections.abc import Container, Iterable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .feriados import load_holidays
from .history import Observation, expand_day
from .profiles import BUCKET_MINUTES, BUCKETS, DAY_TYPES, bucket, day_type
from .store import ARGENTINA

WINDOW = timedelta(days=7)
MAX_GAP = timedelta(minutes=10)
REBALANCE = 6  # bicis; un cambio así entre dos fotos es el camión, no gente


@dataclass
class Frame:
    """Bicis por estación en un momento (habilitadas + fuera de servicio)."""

    at: datetime
    bikes: dict[int, int] = field(default_factory=dict)

    @property
    def total(self) -> int:
        return sum(self.bikes.values())


def frames(observations: Iterable[Observation]) -> list[Frame]:
    by_time: dict[str, Frame] = {}
    for obs in observations:
        frame = by_time.get(obs.observed_at)
        if frame is None:
            at = datetime.strptime(obs.observed_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)
            frame = by_time[obs.observed_at] = Frame(at)
        frame.bikes[obs.station_id] = obs.bikes + obs.bikes_disabled
    return [by_time[s] for s in sorted(by_time)]


def movements(before: Frame, after: Frame) -> dict[int, int]:
    """Cambio de bicis por estación entre dos fotos, sin las reposiciones."""
    return {
        station: after.bikes[station] - bikes
        for station, bikes in before.bikes.items()
        if station in after.bikes and 0 < abs(after.bikes[station] - bikes) < REBALANCE
    }


def build_activity(
    observations: Iterable[Observation], holidays: Container[date] = (), window: timedelta = WINDOW
) -> dict:
    all_frames = frames(observations)
    if all_frames:
        since = all_frames[-1].at - window
        all_frames = [f for f in all_frames if f.at >= since]

    fleet = max((f.total for f in all_frames), default=0)
    departures: dict[int, int] = defaultdict(int)
    arrivals: dict[int, int] = defaultdict(int)
    observed_minutes = 0.0
    # Por tipo de día y franja: minutos observados, préstamos, y suma de bicis en la calle por foto.
    minutes = {kind: [0.0] * BUCKETS for kind in DAY_TYPES}
    started = {kind: [0] * BUCKETS for kind in DAY_TYPES}
    in_use_sum = {kind: [0] * BUCKETS for kind in DAY_TYPES}
    in_use_n = {kind: [0] * BUCKETS for kind in DAY_TYPES}
    days: dict[str, set[str]] = {kind: set() for kind in DAY_TYPES}
    # Por tipo de día y hora: minutos observados y balance por estación (devoluciones − préstamos).
    hour_minutes = {kind: [0.0] * 24 for kind in DAY_TYPES}
    balance: dict[tuple[str, int], list[int]] = defaultdict(lambda: [0] * 24)

    for frame in all_frames:
        kind, slot = day_type(frame.at, holidays), bucket(frame.at)
        in_use_sum[kind][slot] += fleet - frame.total
        in_use_n[kind][slot] += 1

    for before, after in zip(all_frames, all_frames[1:], strict=False):
        gap = after.at - before.at
        if gap > MAX_GAP:
            continue
        middle = before.at + gap / 2
        kind, slot = day_type(middle, holidays), bucket(middle)
        gap_minutes = gap.total_seconds() / 60
        observed_minutes += gap_minutes
        minutes[kind][slot] += gap_minutes
        local = middle.astimezone(ARGENTINA)
        days[kind].add(local.date().isoformat())
        hour_minutes[kind][local.hour] += gap_minutes
        for station, change in movements(before, after).items():
            balance[(kind, station)][local.hour] += change
            if change < 0:
                departures[station] -= change
                started[kind][slot] -= change
            else:
                arrivals[station] += change

    observed_days = observed_minutes / (24 * 60)

    def per_day(count: int) -> float:
        return round(count / observed_days, 1) if observed_days else 0.0

    typical = {}
    for kind in DAY_TYPES:
        if not any(minutes[kind]):
            continue
        typical[kind] = {
            # préstamos en la franja, llevados a 30 minutos observados
            "departures": [
                round(started[kind][b] * BUCKET_MINUTES / m, 1) if m >= 5 else None
                for b, m in enumerate(minutes[kind])
            ],
            "inUse": [
                round(in_use_sum[kind][b] / n) if n else None for b, n in enumerate(in_use_n[kind])
            ],
        }

    def net_per_hour(station: int) -> dict[str, list[float | None]]:
        """Bicis por hora que gana (+) o pierde (−) la estación, por tipo de día y hora."""
        return {
            kind: [
                round(balance[(kind, station)][h] * 60 / m, 1) if m >= 10 else None
                for h, m in enumerate(hour_minutes[kind])
            ]
            for kind in DAY_TYPES
            if any(hour_minutes[kind])
        }

    stations = sorted(set(departures) | set(arrivals))
    return {
        "generatedAt": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "from": all_frames[0].at.strftime("%Y-%m-%dT%H:%M:%SZ") if all_frames else None,
        "to": all_frames[-1].at.strftime("%Y-%m-%dT%H:%M:%SZ") if all_frames else None,
        "observedDays": round(observed_days, 2),
        "days": {kind: len(days[kind]) for kind in DAY_TYPES},
        "bucketMinutes": BUCKET_MINUTES,
        "fleet": fleet,
        "departuresPerDay": per_day(sum(departures.values())),
        "stations": {
            str(s): {
                "departures": per_day(departures[s]),
                "arrivals": per_day(arrivals[s]),
                "net": net_per_hour(s),
            }
            for s in stations
        },
        "typical": typical,
    }


def recent_observations(data_dir: Path, days: int = WINDOW.days + 1) -> Iterator[Observation]:
    """Solo los archivos de los últimos días: no hace falta leer todo el historial."""
    paths = sorted((data_dir / "status").glob("*/*/*.csv"))
    for path in paths[-days:]:
        yield from expand_day(path)


def write_activity(data_dir: Path) -> dict:
    activity = build_activity(recent_observations(data_dir), load_holidays(data_dir))
    out = data_dir / "derived" / "activity.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(activity, separators=(",", ":"), ensure_ascii=False) + "\n")
    return activity


def main() -> None:
    data_dir = (
        Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "data"
    )
    activity = write_activity(data_dir)
    print(
        f"{activity['observedDays']} días observados · flota {activity['fleet']} · "
        f"≈{activity['departuresPerDay']:.0f} préstamos por día"
    )


if __name__ == "__main__":
    main()
