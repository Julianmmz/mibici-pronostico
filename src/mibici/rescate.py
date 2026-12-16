"""Bici al rescate: estaciones que se están por quedar sin bicis o sin lugar.

Como Bike Angels de Citi Bike: si vas para ese lado, devolvé tu bici en la que se está
vaciando o retirá de la que se está llenando, y el sistema se equilibra sin camión.

La regla es simple a propósito: las bicis de ahora más el balance de costumbre de la estación
para la próxima hora (`net` de `activity.json`, devoluciones − préstamos por hora, sin camión),
en pasos de 5 minutos. Si antes de 60 minutos baja de media bici, "se vacía"; si le queda menos
de medio lugar libre, "se llena". La web hace la misma cuenta en vivo (`web/src/rescue.ts`).

Este módulo además mide qué tan seguido acierta: deja afuera un día por vez, calcula el balance
con los demás y compara los avisos de ese día con lo que pasó. Escribe
`data/derived/rescate.json`.

Uso: python -m mibici.rescate [carpeta de datos]
"""

from __future__ import annotations

import json
import sys
from collections.abc import Container, Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .activity import build_activity
from .feriados import load_holidays
from .history import Observation, expand_day
from .profiles import day_type
from .store import ARGENTINA

STEP = 5  # minutos
HORIZON = 60
SAMPLE = timedelta(minutes=10)  # cada cuánto se toma un momento para evaluar
HOURS = range(7, 23)  # horas argentinas evaluadas: de noche casi no hay viajes
DAYS = 7
STAMP = "%Y-%m-%dT%H:%M:%SZ"

Net = Mapping[str, Sequence[float | None]]


def projection(
    net: Net | None,
    bikes: float,
    at: datetime,
    holidays: Container[date] = (),
    horizon: int = HORIZON,
) -> list[float]:
    """Bicis previstas cada STEP minutos hasta `horizon` (sin límites: eso lo decide `risk`)."""
    values = []
    for k in range(1, horizon // STEP + 1):
        middle = at + timedelta(minutes=(k - 0.5) * STEP)
        hours = (net or {}).get(day_type(middle, holidays))
        rate = hours[middle.astimezone(ARGENTINA).hour] if hours else None
        bikes += (rate or 0.0) * STEP / 60
        values.append(bikes)
    return values


def risk(
    net: Net | None,
    bikes: int,
    docks: int,
    at: datetime,
    holidays: Container[date] = (),
    horizon: int = HORIZON,
) -> tuple[str, int] | None:
    """("bicis", minutos) si se queda sin bicis, ("lugares", minutos) si se llena, o None.

    Una estación que ya está vacía (o llena) y no se recupera sola cuenta con 0 minutos.
    """
    total = bikes + docks
    path = projection(net, bikes, at, holidays, horizon)
    if bikes == 0 and (not path or path[-1] < 0.5):
        return ("bicis", 0)
    if docks == 0 and (not path or path[-1] > total - 0.5):
        return ("lugares", 0)
    for k, value in enumerate(path, 1):
        if value < 0.5:
            return ("bicis", k * STEP)
        if value > total - 0.5:
            return ("lugares", k * STEP)
    return None


def _states(observations: list[Observation]) -> list[tuple[datetime, dict[int, Observation]]]:
    by_time: dict[str, dict[int, Observation]] = {}
    for obs in observations:
        by_time.setdefault(obs.observed_at, {})[obs.station_id] = obs
    return [(datetime.strptime(t, STAMP).replace(tzinfo=UTC), by_time[t]) for t in sorted(by_time)]


def evaluate(days: Mapping[date, list[Observation]], holidays: Container[date] = ()) -> dict:
    """Aciertos de los avisos dejando afuera un día por vez.

    Se evalúan momentos cada 10 minutos de 7 a 22 h, en estaciones habilitadas que no están
    vacías ni llenas. Un aviso "se vacía" acierta si la estación llega a 0 bicis en la hora
    siguiente (igual con "se llena" y 0 lugares). Solo cuenta un día si los otros tienen alguno
    de su mismo tipo.
    """
    counts = {need: {"alerts": 0, "hits": 0, "events": 0} for need in ("bicis", "lugares")}
    samples = 0
    used = []
    for test, observations in days.items():
        others = [o for d, obs in days.items() if d != test for o in obs]
        activity = build_activity(others, holidays, window=timedelta(days=len(days) + 1))
        states = _states(observations)
        if not states:
            continue
        kind = day_type(states[len(states) // 2][0], holidays)
        if not activity["days"].get(kind):
            continue
        used.append(test.isoformat())
        nets = {int(s): v["net"] for s, v in activity["stations"].items()}
        last = None
        for i, (at, stations) in enumerate(states):
            if last and at - last < SAMPLE or at.astimezone(ARGENTINA).hour not in HOURS:
                continue
            future = [s for t, s in states[i + 1 :] if t - at <= timedelta(minutes=HORIZON)]
            later = [t for t, _ in states[i + 1 :] if t - at <= timedelta(minutes=HORIZON)]
            if not later or later[-1] - at < timedelta(minutes=HORIZON - 10):
                continue
            last = at
            for sid, obs in stations.items():
                if not (obs.renting and obs.returning) or obs.bikes == 0 or obs.docks == 0:
                    continue
                samples += 1
                alert = risk(nets.get(sid), obs.bikes, obs.docks, at, holidays)
                for need, field in (("bicis", "bikes"), ("lugares", "docks")):
                    happened = any(s.get(sid) and getattr(s[sid], field) == 0 for s in future)
                    warned = alert is not None and alert[0] == need
                    counts[need]["events"] += happened
                    counts[need]["alerts"] += warned
                    counts[need]["hits"] += warned and happened

    def summary(c: dict) -> dict:
        return {
            **c,
            "precision": round(c["hits"] / c["alerts"], 3) if c["alerts"] else None,
            "recall": round(c["hits"] / c["events"], 3) if c["events"] else None,
            "baseRate": round(c["events"] / samples, 4) if samples else None,
        }

    return {
        "generatedAt": datetime.now(UTC).strftime(STAMP),
        "horizonMinutes": HORIZON,
        "testedDays": used,
        "samples": samples,
        "bikes": summary(counts["bicis"]),
        "docks": summary(counts["lugares"]),
    }


def recent_days(data_dir: Path, days: int = DAYS) -> dict[date, list[Observation]]:
    paths = sorted((data_dir / "status").glob("*/*/*.csv"))[-days:]
    return {date.fromisoformat(p.stem): expand_day(p) for p in paths}


def write_rescue(data_dir: Path) -> dict:
    report = evaluate(recent_days(data_dir), load_holidays(data_dir))
    out = data_dir / "derived" / "rescate.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, separators=(",", ":"), ensure_ascii=False) + "\n")
    return report


def main() -> None:
    data_dir = (
        Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "data"
    )
    report = write_rescue(data_dir)
    print(
        f"Días evaluados: {', '.join(report['testedDays']) or 'ninguno'}"
        f" · {report['samples']} casos"
    )
    for key, label in (("bikes", "se vacía"), ("docks", "se llena")):
        r = report[key]
        if r["precision"] is None:
            print(f"  {label}: sin avisos")
            continue
        print(
            f"  {label}: {r['alerts']} avisos, acierta {r['precision']:.0%},"
            f" anticipa {r['recall']:.0%}"
            f" de {r['events']} casos (al azar: {r['baseRate']:.1%})"
        )


if __name__ == "__main__":
    main()
