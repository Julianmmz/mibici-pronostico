"""Clima de Rosario por hora, de Open-Meteo (datos abiertos, sin clave; CC BY 4.0).

La lluvia, el calor y el viento cambian mucho el uso de las bicis, así que el modelo los va a usar.

- Historial: `data/clima/AAAA-MM.csv`, una fila por hora (UTC). Cada actualización trae los últimos
  días de la API de pronóstico, cuyos valores pasados son la mejor estimación del modelo
  meteorológico y se van corrigiendo, así que se sobrescriben. Para completar fechas viejas se usa
  la API de archivo (`--desde`/`--hasta`), que tiene unos días de demora.
- Pronóstico: las próximas horas, en `data/derived/clima_pronostico.json`.

Uso: python -m mibici.clima [--desde AAAA-MM-DD --hasta AAAA-MM-DD] [--datos carpeta]
"""

from __future__ import annotations

import csv
import io
import json
import sys
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import UTC, date, datetime
from pathlib import Path

# Centro de la zona de estaciones (microcentro de Rosario).
LATITUDE = -32.948
LONGITUDE = -60.645

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
USER_AGENT = "mibici-pronostico (+https://github.com/Julianmmz/mibici-pronostico)"

# Variable de Open-Meteo -> columna nuestra.
VARIABLES = {
    "temperature_2m": "temperature",
    "apparent_temperature": "apparent_temperature",
    "precipitation": "precipitation",
    "weather_code": "weather_code",
    "wind_speed_10m": "wind_speed",
    "relative_humidity_2m": "humidity",
}
COLUMNS = ["time", *VARIABLES.values()]
STAMP = "%Y-%m-%dT%H:%M:%SZ"


def parse_hourly(payload: dict) -> list[dict[str, str]]:
    """Respuesta de Open-Meteo (pedida en UTC) -> filas. Se descartan las horas sin ningún dato."""
    if payload.get("error"):
        raise RuntimeError(f"Open-Meteo: {payload.get('reason')}")
    hourly = payload["hourly"]
    rows = []
    for i, stamp in enumerate(hourly["time"]):
        moment = datetime.strptime(stamp, "%Y-%m-%dT%H:%M").replace(tzinfo=UTC)
        values = {
            ours: hourly[theirs][i] if theirs in hourly else None
            for theirs, ours in VARIABLES.items()
        }
        if all(v is None for v in values.values()):
            continue
        rows.append(
            {
                "time": moment.strftime(STAMP),
                **{k: "" if v is None else str(v) for k, v in values.items()},
            }
        )
    return rows


def _get(url: str, params: dict) -> dict:
    query = urllib.parse.urlencode(
        {
            "latitude": LATITUDE,
            "longitude": LONGITUDE,
            "hourly": ",".join(VARIABLES),
            "timezone": "GMT",
            **params,
        }
    )
    request = urllib.request.Request(f"{url}?{query}", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def fetch_recent(past_days: int = 3, forecast_days: int = 2) -> list[dict[str, str]]:
    return parse_hourly(
        _get(FORECAST_URL, {"past_days": past_days, "forecast_days": forecast_days})
    )


def fetch_archive(start: date, end: date) -> list[dict[str, str]]:
    params = {"start_date": start.isoformat(), "end_date": end.isoformat()}
    return parse_hourly(_get(ARCHIVE_URL, params))


def month_file(data_dir: Path, stamp: str) -> Path:
    return data_dir / "clima" / f"{stamp[:7]}.csv"


def _read(path: Path) -> dict[str, dict[str, str]]:
    if not path.exists():
        return {}
    with path.open(newline="", encoding="utf-8") as f:
        return {row["time"]: row for row in csv.DictReader(f)}


def store_history(data_dir: Path, rows: list[dict[str, str]]) -> list[Path]:
    """Guarda cada fila en su archivo mensual (pisa horas repetidas). Devuelve los que cambiaron."""
    by_month: dict[Path, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        by_month[month_file(data_dir, row["time"])].append(row)

    changed = []
    for path, new_rows in sorted(by_month.items()):
        merged = _read(path)
        merged.update({row["time"]: row for row in new_rows})
        buffer = io.StringIO()
        writer = csv.DictWriter(buffer, fieldnames=COLUMNS, lineterminator="\n")
        writer.writeheader()
        writer.writerows(merged[t] for t in sorted(merged))
        content = buffer.getvalue()
        if path.exists() and path.read_text(encoding="utf-8") == content:
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        changed.append(path)
    return changed


def update_weather(data_dir: Path, now: datetime) -> list[Path]:
    """Trae los últimos días y el pronóstico: lo pasado va al historial y lo que viene, aparte."""
    rows = fetch_recent()
    cut = now.strftime(STAMP)
    changed = store_history(data_dir, [r for r in rows if r["time"] <= cut])
    forecast = {
        "generatedAt": cut,
        "source": "Open-Meteo (open-meteo.com), CC BY 4.0",
        "hours": [r for r in rows if r["time"] > cut],
    }
    out = data_dir / "derived" / "clima_pronostico.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(forecast, ensure_ascii=False, separators=(",", ":")) + "\n")
    return [*changed, out]


def load_weather(data_dir: Path) -> dict[datetime, dict[str, float | None]]:
    """Historial completo: hora UTC -> variables (None si falta el dato)."""
    weather: dict[datetime, dict[str, float | None]] = {}
    for path in sorted((data_dir / "clima").glob("*.csv")):
        for stamp, row in _read(path).items():
            moment = datetime.strptime(stamp, STAMP).replace(tzinfo=UTC)
            weather[moment] = {k: float(row[k]) if row[k] else None for k in VARIABLES.values()}
    return weather


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    if "--datos" in args:
        data_dir = Path(args[args.index("--datos") + 1])
    if "--desde" in args:
        start = date.fromisoformat(args[args.index("--desde") + 1])
        end = date.fromisoformat(args[args.index("--hasta") + 1]) if "--hasta" in args else start
        changed = store_history(data_dir, fetch_archive(start, end))
    else:
        changed = update_weather(data_dir, datetime.now(UTC))
    print("\n".join(f"Actualizado: {p}" for p in changed) or "Sin cambios")


if __name__ == "__main__":
    main()
