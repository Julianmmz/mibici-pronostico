"""Toma una observación del feed y la guarda.

Uso: python -m mibici.collect [carpeta_de_datos]
Lo corre GitHub Actions cada 5 minutos (.github/workflows/collect.yml).
"""

from __future__ import annotations

import sys
from pathlib import Path

from .gbfs import fetch_feed, parse_information, parse_status
from .store import append_snapshot, write_stations

DEFAULT_DATA_DIR = Path(__file__).resolve().parents[2] / "data"


def collect(data_dir: Path) -> str:
    status = parse_status(fetch_feed("station_status"))
    if not status.stations:
        raise RuntimeError("El feed devolvió cero estaciones")

    rows = append_snapshot(data_dir, status)
    stations_changed = write_stations(
        data_dir, parse_information(fetch_feed("station_information"))
    )

    bikes = sum(s.bikes for s in status.stations)
    return (
        f"{status.updated_at:%Y-%m-%d %H:%M}Z · {len(status.stations)} estaciones · "
        f"{bikes} bicis disponibles · {rows} filas nuevas"
        + (" · estaciones actualizadas" if stations_changed else "")
    )


def main() -> None:
    data_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_DATA_DIR
    print(collect(data_dir))


if __name__ == "__main__":
    main()
