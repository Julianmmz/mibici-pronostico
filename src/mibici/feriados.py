"""Feriados nacionales de Argentina.

Los días no laborables cambian año a año (feriados trasladables, puentes turísticos y feriados
extraordinarios por decreto), así que no se calculan: se bajan de ArgentinaDatos
(github.com/enzonotario/esjs-argentina-datos-api), un conjunto de datos abierto que se mantiene al
día, y se guardan en `data/feriados.csv`. Para el día típico, un feriado se trata como un domingo.

Uso: python -m mibici.feriados [año ...] [--datos carpeta]
Sin años, actualiza el actual y el siguiente.
"""

from __future__ import annotations

import csv
import io
import json
import sys
import urllib.request
from datetime import date, datetime
from pathlib import Path

from .store import ARGENTINA

SOURCE_URL = (
    "https://raw.githubusercontent.com/enzonotario/esjs-argentina-datos-api/main/"
    "datos/v1/feriados/{year}/index.json"
)
COLUMNS = ["fecha", "tipo", "nombre"]
USER_AGENT = "mibici-pronostico (+https://github.com/Julianmmz/mibici-pronostico)"


def parse_year(payload: list[dict]) -> list[dict[str, str]]:
    """Normaliza la respuesta de ArgentinaDatos a filas de `feriados.csv`."""
    rows = []
    for item in payload:
        day = date.fromisoformat(item["fecha"])  # valida el formato
        rows.append(
            {"fecha": day.isoformat(), "tipo": item["tipo"], "nombre": item["nombre"].strip()}
        )
    return sorted(rows, key=lambda r: r["fecha"])


def fetch_year(year: int) -> list[dict[str, str]]:
    request = urllib.request.Request(
        SOURCE_URL.format(year=year), headers={"User-Agent": USER_AGENT}
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        return parse_year(json.load(response))


def read_csv(path: Path) -> list[dict[str, str]]:
    if not path.exists():
        return []
    with path.open(newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def merge(
    current: list[dict[str, str]], fresh: dict[int, list[dict[str, str]]]
) -> list[dict[str, str]]:
    """Reemplaza por completo los años bajados y conserva el resto (por ejemplo, años pasados)."""
    kept = [row for row in current if int(row["fecha"][:4]) not in fresh]
    merged = kept + [row for rows in fresh.values() for row in rows]
    return sorted(merged, key=lambda r: r["fecha"])


def write_csv(path: Path, rows: list[dict[str, str]]) -> bool:
    """Escribe el archivo solo si cambió. Devuelve True si lo escribió."""
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=COLUMNS, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    content = buffer.getvalue()
    if path.exists() and path.read_text(encoding="utf-8") == content:
        return False
    path.write_text(content, encoding="utf-8")
    return True


def load_holidays(data_dir: Path) -> dict[date, str]:
    """Fecha -> nombre de cada día no laborable conocido."""
    return {
        date.fromisoformat(r["fecha"]): r["nombre"] for r in read_csv(data_dir / "feriados.csv")
    }


def update_holidays(data_dir: Path, years: list[int] | None = None) -> bool:
    """Baja los años pedidos (por defecto, el actual y el siguiente). True si el archivo cambió."""
    this_year = datetime.now(ARGENTINA).year
    fresh = {}
    for year in years or [this_year, this_year + 1]:
        try:
            fresh[year] = fetch_year(year)
        except Exception as error:  # un año todavía no publicado no frena al resto
            print(f"{year}: no se pudo bajar ({error})", file=sys.stderr)
    path = data_dir / "feriados.csv"
    return write_csv(path, merge(read_csv(path), fresh))


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    if "--datos" in args:
        i = args.index("--datos")
        data_dir = Path(args[i + 1])
        del args[i : i + 2]
    changed = update_holidays(data_dir, [int(a) for a in args] or None)
    print("Feriados actualizados" if changed else "Feriados sin cambios")


if __name__ == "__main__":
    main()
