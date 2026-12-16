"""Red de calles por donde se puede andar en bici, desde OpenStreetMap, como grafo compacto.

Es la base del análisis de "dónde faltan ciclovías" (`mibici.corredores`): para mandar cada viaje
estimado por el camino más corto hace falta el grafo de calles, con sus sentidos de circulación y
qué cuadras ya tienen ciclovía. Se baja con Overpass (desde este entorno de Claude no responde:
corre en GitHub Actions) y se guarda en `data/calles.json`. Cambia poco: se actualiza una vez por
mes.

Formato:
- `nodes`: [lon, lat] de cada esquina (o extremo de calle);
- `edges`: [desde, hasta, metros, sentido, ciclovía, calle, puntos intermedios]. Sentido: 0 doble
  mano para bici, 1 solo de desde a hasta. Ciclovía: 0 no, 1 separada, 2 carril pintado, 3 senda
  compartida. Calle: índice en `names` (-1 sin nombre). Puntos intermedios: [lon, lat, lon, lat, …].

Uso: python -m mibici.calles [--datos carpeta]
"""

from __future__ import annotations

import json
import math
import sys
import urllib.parse
import urllib.request
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from .ciclovias import M_LAT, M_LON, OVERPASS_URL, USER_AGENT, kind

# Sur, oeste, norte, este: las estaciones con un margen de ~1,5 km.
BBOX = (-33.02, -60.73, -32.86, -60.61)
STAMP = "%Y-%m-%dT%H:%M:%SZ"
MAX_AGE_DAYS = 30

ROADS = (
    "primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|"
    "residential|living_street|service|road|cycleway|pedestrian|path|footway|track"
)
LANE_CODE = {None: 0, "ciclovia": 1, "carril": 2, "senda": 3}


def query(bbox: tuple[float, float, float, float] = BBOX) -> str:
    b = ",".join(str(x) for x in bbox)
    return f"""[out:json][timeout:120];
way["highway"~"^({ROADS})$"]({b});
out body geom;"""


def rideable(tags: dict[str, str]) -> bool:
    """Si se puede andar en bici por esta vía."""
    highway = tags.get("highway", "")
    if tags.get("access") in ("no", "private") or tags.get("bicycle") in ("no", "dismount"):
        return False
    if tags.get("area") == "yes":
        return False
    if highway == "service" and tags.get("service") in ("parking_aisle", "driveway"):
        return False
    if highway in ("footway", "path", "pedestrian", "track"):
        # Caminos peatonales solo si están habilitados para bici (o son peatonales anchas).
        return tags.get("bicycle") in ("yes", "designated") or highway == "pedestrian"
    return True


def oneway_for_bikes(tags: dict[str, str]) -> int:
    """1 si la bici solo puede ir en el sentido de la vía, -1 si solo al revés, 0 doble mano."""
    if tags.get("oneway:bicycle") == "no":
        return 0
    if any(tags.get(k, "").startswith("opposite") for k in ("cycleway", "cycleway:left")):
        return 0
    if tags.get("highway") == "cycleway" and "oneway" not in tags:
        return 0
    value = tags.get("oneway", "no")
    if value in ("yes", "true", "1"):
        return 1
    if value == "-1":
        return -1
    return 1 if tags.get("junction") == "roundabout" else 0


def meters(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot((a[0] - b[0]) * M_LON, (a[1] - b[1]) * M_LAT)


def build(payload: dict, now: datetime) -> dict:
    """Arma el grafo: cada vía se corta en las esquinas (nodos compartidos con otra vía)."""
    ways = []
    for element in payload.get("elements", []):
        tags = element.get("tags", {})
        if element.get("type") != "way" or not rideable(tags) or len(element.get("nodes", [])) < 2:
            continue
        geometry = [(round(p["lon"], 6), round(p["lat"], 6)) for p in element["geometry"]]
        ways.append((element["id"], element["nodes"], geometry, tags))
    ways.sort(key=lambda w: w[0])

    uses = Counter(node for _, nodes, _, _ in ways for node in nodes)
    index: dict[int, int] = {}
    nodes: list[list[float]] = []
    names: dict[str, int] = {}
    edges = []

    def vertex(node_id: int, point: tuple[float, float]) -> int:
        if node_id not in index:
            index[node_id] = len(nodes)
            nodes.append([round(point[0], 5), round(point[1], 5)])
        return index[node_id]

    for _, way_nodes, geometry, tags in ways:
        direction = oneway_for_bikes(tags)
        lane = LANE_CODE[kind(tags)]
        name = tags.get("name")
        name_index = names.setdefault(name, len(names)) if name else -1
        start = 0
        for i in range(1, len(way_nodes)):
            if i < len(way_nodes) - 1 and uses[way_nodes[i]] < 2:
                continue
            a, b = vertex(way_nodes[start], geometry[start]), vertex(way_nodes[i], geometry[i])
            length = sum(meters(geometry[k], geometry[k + 1]) for k in range(start, i))
            middle = [round(c, 5) for point in geometry[start + 1 : i] for c in point]
            if direction == -1:
                a, b, middle = b, a, _reverse(middle)
            if a != b:
                edges.append([a, b, round(length, 1), abs(direction), lane, name_index, middle])
            start = i

    return {
        "generatedAt": now.strftime(STAMP),
        "source": "© OpenStreetMap contributors (ODbL)",
        "bbox": list(BBOX),
        "nodes": nodes,
        "names": list(names),
        "edges": edges,
    }


def _reverse(flat: list[float]) -> list[float]:
    pairs = [flat[i : i + 2] for i in range(0, len(flat), 2)]
    return [c for pair in reversed(pairs) for c in pair]


def fetch(bbox: tuple[float, float, float, float] = BBOX) -> dict:
    body = urllib.parse.urlencode({"data": query(bbox)}).encode()
    request = urllib.request.Request(OVERPASS_URL, data=body, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=180) as response:
        return json.load(response)


def update_streets(data_dir: Path, now: datetime) -> int:
    graph = build(fetch(), now)
    if len(graph["edges"]) < 1000:
        raise RuntimeError(f"Overpass devolvió muy pocas calles ({len(graph['edges'])})")
    out = data_dir / "calles.json"
    out.write_text(json.dumps(graph, separators=(",", ":"), ensure_ascii=False) + "\n")
    return len(graph["edges"])


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    if "--datos" in args:
        data_dir = Path(args[args.index("--datos") + 1])
    count = update_streets(data_dir, datetime.now(UTC))
    print(f"{count} cuadras en data/calles.json")


if __name__ == "__main__":
    main()
