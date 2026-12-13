"""Ciclovías de Rosario, desde OpenStreetMap.

El portal de datos abiertos de Rosario tiene la red de ciclovías, pero corta las conexiones desde
fuera de Argentina (y GitHub Actions corre afuera). OpenStreetMap la tiene cargada y se puede
consultar con la API de Overpass. Se guarda como GeoJSON en `data/ciclovias.geojson` para que la web
la dibuje y la use para elegir recorridos. Cambia poco, así que se actualiza una vez por semana.

Tipos:
- "ciclovia": separada del tránsito (highway=cycleway, o cycleway=track en una calle);
- "carril": carril pintado sobre la calzada (cycleway=lane);
- "senda": senda compartida con peatones habilitada para bici (bicycle=designated en un camino
  peatonal).

Uso: python -m mibici.ciclovias [--datos carpeta]
"""

from __future__ import annotations

import json
import math
import sys
import urllib.parse
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
USER_AGENT = "mibici-pronostico (+https://github.com/Julianmmz/mibici-pronostico)"
# Sur, oeste, norte, este: Rosario y alrededores (el mismo rectángulo que la búsqueda de la web).
BBOX = (-33.05, -60.80, -32.86, -60.58)
STAMP = "%Y-%m-%dT%H:%M:%SZ"

SIDES = ("cycleway", "cycleway:both", "cycleway:left", "cycleway:right")
# Metros por grado cerca de Rosario, para simplificar las líneas.
M_LAT = 110_900
M_LON = 93_400
TOLERANCE = 2.0  # metros: menos que el ancho de una calle


def query(bbox: tuple[float, float, float, float] = BBOX) -> str:
    b = ",".join(str(x) for x in bbox)
    return f"""[out:json][timeout:60];
(
  way["highway"="cycleway"]({b});
  way["cycleway"~"^(lane|track|opposite_lane|opposite_track)$"]({b});
  way["cycleway:both"~"^(lane|track)$"]({b});
  way["cycleway:left"~"^(lane|track)$"]({b});
  way["cycleway:right"~"^(lane|track)$"]({b});
  way["bicycle"="designated"]["highway"~"^(path|footway|pedestrian)$"]({b});
);
out tags geom;"""


def kind(tags: dict[str, str]) -> str | None:
    """Tipo de infraestructura de una vía de OSM; None si no es para bicis o no está habilitada."""
    if tags.get("access") in ("no", "private") or tags.get("bicycle") == "no":
        return None
    if tags.get("highway") == "cycleway":
        return "ciclovia"
    values = {tags.get(k, "") for k in SIDES}
    if values & {"track", "opposite_track"}:
        return "ciclovia"
    if values & {"lane", "opposite_lane"}:
        return "carril"
    if tags.get("bicycle") == "designated":
        return "senda"
    return None


def _offset(p: list[float], a: list[float], b: list[float]) -> float:
    """Distancia en metros de p al tramo a-b (proyección plana local)."""
    ax, ay = (a[0] - p[0]) * M_LON, (a[1] - p[1]) * M_LAT
    bx, by = (b[0] - p[0]) * M_LON, (b[1] - p[1]) * M_LAT
    dx, dy = bx - ax, by - ay
    length = dx * dx + dy * dy
    t = 0.0 if length == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / length))
    return math.hypot(ax + t * dx, ay + t * dy)


def simplify(coords: list[list[float]], tolerance: float = TOLERANCE) -> list[list[float]]:
    """Douglas-Peucker: saca los puntos que se apartan menos de `tolerance` metros de la línea."""
    if len(coords) < 3:
        return coords
    index, worst = 0, 0.0
    for i in range(1, len(coords) - 1):
        d = _offset(coords[i], coords[0], coords[-1])
        if d > worst:
            index, worst = i, d
    if worst <= tolerance:
        return [coords[0], coords[-1]]
    return simplify(coords[: index + 1], tolerance)[:-1] + simplify(coords[index:], tolerance)


def parse(payload: dict, now: datetime) -> dict:
    """Convierte la respuesta de Overpass (`out tags geom`) en un FeatureCollection compacto.

    Solo guarda lo que usa la web (el tipo y la línea simplificada), para que el archivo pese poco.
    """
    features = []
    for element in payload.get("elements", []):
        if element.get("type") != "way":
            continue
        tipo = kind(element.get("tags", {}))
        coords = [
            [round(p["lon"], 5), round(p["lat"], 5)] for p in element.get("geometry", []) if p
        ]
        # Puntos repetidos al redondear no aportan nada.
        coords = [c for i, c in enumerate(coords) if i == 0 or c != coords[i - 1]]
        if tipo is None or len(coords) < 2:
            continue
        features.append(
            (
                element["id"],  # para que el orden sea estable entre descargas
                {
                    "type": "Feature",
                    "properties": {"tipo": tipo},
                    "geometry": {"type": "LineString", "coordinates": simplify(coords)},
                },
            )
        )
    return {
        "type": "FeatureCollection",
        "generatedAt": now.astimezone(UTC).strftime(STAMP),
        "source": "© OpenStreetMap contributors (ODbL), vía Overpass API",
        "features": [feature for _, feature in sorted(features, key=lambda f: f[0])],
    }


def fetch(bbox: tuple[float, float, float, float] = BBOX) -> dict:
    body = urllib.parse.urlencode({"data": query(bbox)}).encode()
    request = urllib.request.Request(OVERPASS_URL, data=body, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=90) as response:
        return json.load(response)


def update_bike_lanes(data_dir: Path, now: datetime) -> int:
    """Baja las ciclovías y las guarda. Devuelve cuántos tramos hay.

    Si Overpass devuelve una respuesta vacía (pasa cuando está saturado), no pisa el archivo.
    """
    collection = parse(fetch(), now)
    if not collection["features"]:
        raise RuntimeError("Overpass no devolvió ciclovías")
    path = data_dir / "ciclovias.geojson"
    path.write_text(json.dumps(collection, ensure_ascii=False, separators=(",", ":")) + "\n")
    return len(collection["features"])


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    if "--datos" in args:
        data_dir = Path(args[args.index("--datos") + 1])
    count = update_bike_lanes(data_dir, datetime.now(UTC))
    print(f"{count} tramos de ciclovía en {data_dir / 'ciclovias.geojson'}")


if __name__ == "__main__":
    main()
