"""Reposiciones con camión: cuándo y dónde pasa, y si lo hace siempre a la misma hora.

El feed no dice nada del camión, pero se nota: entre dos fotos seguidas (≤10 min) una estación
gana o pierde de golpe 6 bicis o más (`activity.REBALANCE`; una persona mueve una por vez).
Dos cuidados:

- **Ruido del feed**: a veces una estación "pierde" 7 bicis y 5 minutos después las "recupera"
  (el total de anclajes no cambia). Un camión no saca y vuelve a poner lo mismo, así que un salto
  que se deshace en ≤30 min con otro parecido al revés se descarta, las dos mitades.
- **Es un piso**: un camión que deja 4 bicis no se distingue de 4 personas, y un grupo grande que
  sale junto podría parecer camión. Por eso "probable".

Regularidad, por estación, sentido (pone/saca) y tipo de día (hábil o fin de semana/feriado): la
ventana de 90 minutos que junta reposiciones de más días distintos. "Regular" si pasó en ≥3 días
y en al menos el 60 % de los días observados de ese tipo; "a veces" si pasó en 2 días; si no, sin
horario fijo.

Uso: python -m mibici.camion [carpeta de datos]
Escribe `data/derived/camion.json`.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from collections.abc import Container, Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .activity import MAX_GAP, REBALANCE, Frame, frames
from .feriados import load_holidays
from .history import Observation, expand_day
from .profiles import day_type
from .store import ARGENTINA

DAYS = 28  # cuántos días mirar
UNDO = timedelta(minutes=30)
WINDOW_MINUTES = 90
REGULAR_DAYS = 3
REGULAR_SHARE = 0.6
FULL_DAY_HOURS = 12  # un día cuenta como observado si tiene al menos tantas horas de fotos
RECENT = timedelta(days=2)
STAMP = "%Y-%m-%dT%H:%M:%SZ"


@dataclass
class Event:
    at: datetime
    station: int
    change: int  # + pone, − saca
    noise: bool = False


def kind_of(moment: datetime, holidays: Container[date] = ()) -> str:
    return "habil" if day_type(moment, holidays) == "habil" else "finde"


def detect(all_frames: list[Frame]) -> list[Event]:
    """Saltos de REBALANCE bicis o más entre fotos seguidas, marcando los que se deshacen."""
    by_station: dict[int, list[Event]] = defaultdict(list)
    for before, after in zip(all_frames, all_frames[1:], strict=False):
        if after.at - before.at > MAX_GAP:
            continue
        for station, bikes in before.bikes.items():
            change = after.bikes.get(station, bikes) - bikes
            if abs(change) >= REBALANCE:
                by_station[station].append(Event(after.at, station, change))
    for events in by_station.values():
        for i, first in enumerate(events):
            if first.noise:
                continue
            for second in events[i + 1 :]:
                if second.at - first.at > UNDO:
                    break
                opposite = (first.change > 0) != (second.change > 0)
                if not second.noise and opposite and abs(second.change) >= abs(first.change) - 1:
                    first.noise = second.noise = True
                    break
    return sorted((e for es in by_station.values() for e in es), key=lambda e: (e.at, e.station))


def observed_days(all_frames: list[Frame], holidays: Container[date] = ()) -> dict[str, list[str]]:
    """Días con al menos FULL_DAY_HOURS horas de fotos, por tipo (hábil / fin de semana)."""
    minutes: dict[date, float] = defaultdict(float)
    for before, after in zip(all_frames, all_frames[1:], strict=False):
        gap = after.at - before.at
        if gap <= MAX_GAP:
            minutes[before.at.astimezone(ARGENTINA).date()] += gap.total_seconds() / 60
    days: dict[str, list[str]] = {"habil": [], "finde": []}
    for day, total in sorted(minutes.items()):
        if total >= FULL_DAY_HOURS * 60:
            noon = datetime(day.year, day.month, day.day, 12, tzinfo=ARGENTINA)
            days[kind_of(noon, holidays)].append(day.isoformat())
    return days


def _clock(minutes: int) -> str:
    return f"{minutes // 60}:{minutes % 60:02d}"


def patterns(events: list[Event], days: dict[str, list[str]], holidays: Container[date] = ()):
    """Horarios en que el camión suele pasar por una estación (ver el docstring del módulo)."""
    groups: dict[tuple[str, str], list[tuple[int, str, int]]] = defaultdict(list)
    for e in events:
        local = e.at.astimezone(ARGENTINA)
        if local.date().isoformat() not in days[kind_of(e.at, holidays)]:
            continue
        key = (kind_of(e.at, holidays), "pone" if e.change > 0 else "saca")
        groups[key].append((local.hour * 60 + local.minute, local.date().isoformat(), e.change))
    result = []
    for (kind, direction), visits in groups.items():
        left = sorted(visits)
        while left:
            best: list[tuple[int, str, int]] = []
            for start, _, _ in left:
                inside = [v for v in left if start <= v[0] <= start + WINDOW_MINUTES]
                if len({d for _, d, _ in inside}) > len({d for _, d, _ in best}):
                    best = inside
            n_days = len({d for _, d, _ in best})
            if n_days < 2:
                break
            of_days = len(days[kind])
            regular = n_days >= REGULAR_DAYS and n_days >= REGULAR_SHARE * of_days
            start, end = best[0][0], best[-1][0]
            result.append(
                {
                    "kind": kind,
                    "direction": direction,
                    "from": _clock(start // 15 * 15),
                    "to": _clock(min(24 * 60 - 1, -(-end // 15) * 15)),
                    "days": n_days,
                    "ofDays": of_days,
                    "bikes": round(sum(abs(c) for _, _, c in best) / len(best)),
                    "level": "regular" if regular else "a veces",
                }
            )
            left = [v for v in left if v not in best]
    return sorted(result, key=lambda p: (p["level"] != "regular", -p["days"], p["from"]))


def build(
    observations: Iterable[Observation], holidays: Container[date] = (), now: datetime | None = None
) -> dict:
    all_frames = frames(observations)
    events = detect(all_frames)
    real = [e for e in events if not e.noise]
    days = observed_days(all_frames, holidays)
    n_days = len(days["habil"]) + len(days["finde"])
    counted = {d for ds in days.values() for d in ds}
    in_days = [e for e in real if e.at.astimezone(ARGENTINA).date().isoformat() in counted]

    hours = [0] * 24
    for e in in_days:
        hours[e.at.astimezone(ARGENTINA).hour] += 1

    stations: dict[int, list[Event]] = defaultdict(list)
    for e in real:
        stations[e.station].append(e)
    last = (now or (all_frames[-1].at if all_frames else datetime.now(UTC))) - RECENT

    def summary(station_events: list[Event]) -> dict:
        return {
            "placed": sum(e.change for e in station_events if e.change > 0),
            "removed": -sum(e.change for e in station_events if e.change < 0),
            "visits": len(station_events),
            "patterns": patterns(station_events, days, holidays),
            "recent": [[e.at.strftime(STAMP), e.change] for e in station_events if e.at >= last],
        }

    return {
        "generatedAt": datetime.now(UTC).strftime(STAMP),
        "from": all_frames[0].at.strftime(STAMP) if all_frames else None,
        "to": all_frames[-1].at.strftime(STAMP) if all_frames else None,
        "days": days,
        "threshold": REBALANCE,
        "visitsPerDay": round(len(in_days) / n_days, 1) if n_days else None,
        "bikesPerDay": round(sum(abs(e.change) for e in in_days) / n_days) if n_days else None,
        "noiseDiscarded": sum(e.noise for e in events),
        # Reposiciones por hora del día (ART), sumadas en los días observados.
        "byHour": hours,
        "stations": {str(s): summary(es) for s, es in sorted(stations.items())},
    }


def recent_observations(data_dir: Path, days: int = DAYS) -> Iterable[Observation]:
    for path in sorted((data_dir / "status").glob("*/*/*.csv"))[-days:]:
        yield from expand_day(path)


def write_trucks(data_dir: Path) -> dict:
    report = build(recent_observations(data_dir), load_holidays(data_dir))
    out = data_dir / "derived" / "camion.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, separators=(",", ":"), ensure_ascii=False) + "\n")
    return report


def main() -> None:
    data_dir = (
        Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "data"
    )
    report = write_trucks(data_dir)
    names = {}
    try:
        import csv

        with (data_dir / "stations.csv").open(newline="") as f:
            names = {r["station_id"]: r["name"] for r in csv.DictReader(f)}
    except OSError:
        pass
    print(
        f"Días: {len(report['days']['habil'])} hábiles, {len(report['days']['finde'])} de fin de"
        f" semana · ~{report['visitsPerDay']} reposiciones y ~{report['bikesPerDay']} bicis por día"
        f" · {report['noiseDiscarded']} saltos descartados como ruido"
    )
    busiest = max(report["byHour"]) or 1
    for hour, n in enumerate(report["byHour"]):
        if n:
            print(f"  {hour:2}h {'█' * round(20 * n / busiest)} {n}")
    for sid, s in report["stations"].items():
        for p in s["patterns"]:
            print(
                f"  {names.get(sid, sid)}: {p['direction']} ~{p['bikes']} entre {p['from']} y"
                f" {p['to']} ({p['kind']}, {p['days']} de {p['ofDays']} días, {p['level']})"
            )


if __name__ == "__main__":
    main()
