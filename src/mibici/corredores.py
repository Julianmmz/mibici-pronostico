"""Dónde faltan ciclovías: las cuadras por donde pasarían más viajes de Mi Bici sin tener ciclovía.

No hay datos públicos de viajes (origen y destino de cada uno), así que se estiman:

1. **Viajes entre estaciones** con un modelo de gravedad, el clásico de planificación de
   transporte: los viajes que salen de una estación se reparten entre las demás según cuántos viajes
   reciben y cuán lejos están, T(i→j) = salidas(i) · llegadas(j) · e^(−distancia/L) / Σ. Las salidas
   y llegadas por día salen de `activity.json`; L (la distancia típica de un viaje) no se conoce,
   así que se prueba con varias y se marca qué resultados se mantienen con todas.
2. **Recorrido de cada viaje**: el camino más corto en bici por la red de calles (`calles.json`),
   respetando las manos únicas y con las cuadras con ciclovía un 20 % "más cortas", porque quien
   puede elige ir por ciclovía.
3. **Corredores**: se suman los viajes que pasan por cada cuadra y se agrupan las cuadras seguidas
   de la misma calle sin ciclovía. Se ordenan por kilómetros recorridos sin ciclovía por día.

Es una estimación para señalar candidatos, no un conteo: lo que dice es "si la gente va de donde a
donde suele ir Mi Bici por el camino más corto, por acá pasarían muchos sin ciclovía".

Uso: python -m mibici.corredores [--datos carpeta]
Escribe `data/derived/corredores.json`.
"""

from __future__ import annotations

import csv
import heapq
import json
import math
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from .ciclovias import M_LAT, M_LON

DISTANCES = (1200.0, 2000.0, 3000.0)  # L del modelo de gravedad, en metros
MAIN_DISTANCE = 2000.0
LANE_BONUS = 0.8  # una cuadra con ciclovía "cuesta" el 80 % de su largo
TOP = 15
MIN_CORRIDOR_METERS = 300
# Una ciclovía dibujada aparte (en el cantero central o la vereda) cubre la calle de al lado si
# corre en la misma dirección a menos de esta distancia.
PARALLEL_METERS = 30.0
PARALLEL_DEGREES = 25.0
SAME_STREET_METERS = 60.0  # las dos manos de un bulevar cuentan como un solo corredor
STAMP = "%Y-%m-%dT%H:%M:%SZ"


@dataclass
class Graph:
    nodes: list[tuple[float, float]]
    names: list[str]
    # Por cuadra: desde, hasta, metros, mano única, ciclovía, calle, puntos intermedios.
    edges: list[list]
    # Por nodo: (cuadra, vecino) hacia donde se puede ir.
    out: list[list[tuple[int, int]]] = field(default_factory=list)
    # Por cuadra: tipo de ciclovía propio o de una paralela pegada (0 si no tiene).
    lane: list[int] = field(default_factory=list)

    @classmethod
    def from_json(cls, data: dict) -> Graph:
        graph = cls([tuple(n) for n in data["nodes"]], data["names"], data["edges"])
        graph.out = [[] for _ in graph.nodes]
        for i, (a, b, _, oneway, *_rest) in enumerate(graph.edges):
            graph.out[a].append((i, b))
            if not oneway:
                graph.out[b].append((i, a))
        graph.lane = covered_by_lanes(graph)
        return graph

    def points(self, edge: int) -> list[tuple[float, float]]:
        a, b, *_rest, middle = self.edges[edge]
        inner = [(middle[k], middle[k + 1]) for k in range(0, len(middle), 2)]
        return [self.nodes[a], *inner, self.nodes[b]]

    def cost(self, edge: int) -> float:
        return self.edges[edge][2] * (LANE_BONUS if self.lane[edge] else 1.0)

    def nearest(self, lon: float, lat: float) -> int:
        """La esquina más cercana que tiene salida (para ubicar cada estación en el grafo)."""
        best, best_d = -1, math.inf
        for i, (x, y) in enumerate(self.nodes):
            if not self.out[i]:
                continue
            d = ((x - lon) * M_LON) ** 2 + ((y - lat) * M_LAT) ** 2
            if d < best_d:
                best, best_d = i, d
        return best


def _xy(point: tuple[float, float]) -> tuple[float, float]:
    return point[0] * M_LON, point[1] * M_LAT


def _along(points: list[tuple[float, float]], share: float) -> tuple[tuple[float, float], float]:
    """El punto a `share` del largo de la línea (en metros) y la dirección del tramo, en grados."""
    xy = [_xy(p) for p in points]
    lengths = [math.dist(p, q) for p, q in zip(xy, xy[1:], strict=False)]
    target = sum(lengths) * share
    for (p, q), length in zip(zip(xy, xy[1:], strict=False), lengths, strict=True):
        if target <= length or length == sum(lengths):
            t = target / length if length else 0.0
            angle = math.degrees(math.atan2(q[1] - p[1], q[0] - p[0]))
            return (p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t), angle
        target -= length
    p, q = xy[-2], xy[-1]
    return q, math.degrees(math.atan2(q[1] - p[1], q[0] - p[0]))


def covered_by_lanes(graph: Graph) -> list[int]:
    """Tipo de ciclovía de cada cuadra, contando la de una ciclovía paralela pegada a la calle.

    En OpenStreetMap la ciclovía de un bulevar suele ser otra línea (por el cantero central o la
    vereda). Una cuadra sin ciclovía propia queda cubierta si a 1/4, 1/2 y 3/4 de su largo hay un
    tramo de ciclovía a menos de PARALLEL_METERS y en la misma dirección (±PARALLEL_DEGREES).
    """
    cell = PARALLEL_METERS
    grid: dict[tuple[int, int], list[tuple[tuple, tuple, int]]] = defaultdict(list)
    for i, edge in enumerate(graph.edges):
        if not edge[4]:
            continue
        xy = [_xy(p) for p in graph.points(i)]
        for p, q in zip(xy, xy[1:], strict=False):
            # El segmento va en todas las celdas de su rectángulo (son tramos cortos).
            x0, x1 = sorted((int(p[0] // cell), int(q[0] // cell)))
            y0, y1 = sorted((int(p[1] // cell), int(q[1] // cell)))
            for gx in range(x0, x1 + 1):
                for gy in range(y0, y1 + 1):
                    grid[(gx, gy)].append((p, q, edge[4]))

    def nearby_lane(point: tuple[float, float], angle: float) -> int:
        gx, gy = int(point[0] // cell), int(point[1] // cell)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for p, q, kind in grid.get((gx + dx, gy + dy), ()):
                    seg = math.degrees(math.atan2(q[1] - p[1], q[0] - p[0]))
                    diff = abs((angle - seg + 90) % 180 - 90)  # sin importar el sentido
                    if (
                        diff <= PARALLEL_DEGREES
                        and _segment_distance(point, p, q) <= PARALLEL_METERS
                    ):
                        return kind
        return 0

    lanes = []
    for i, edge in enumerate(graph.edges):
        if edge[4]:
            lanes.append(edge[4])
            continue
        points = graph.points(i)
        kinds = [nearby_lane(*_along(points, share)) for share in (0.25, 0.5, 0.75)]
        lanes.append(kinds[1] if all(kinds) else 0)
    return lanes


def _segment_distance(point: tuple, p: tuple, q: tuple) -> float:
    dx, dy = q[0] - p[0], q[1] - p[1]
    length2 = dx * dx + dy * dy
    t = 0.0 if not length2 else ((point[0] - p[0]) * dx + (point[1] - p[1]) * dy) / length2
    t = max(0.0, min(1.0, t))
    return math.dist(point, (p[0] + dx * t, p[1] + dy * t))


def gravity(
    points: dict[int, tuple[float, float]],
    departures: dict[int, float],
    arrivals: dict[int, float],
    distance: float,
) -> dict[tuple[int, int], float]:
    """Viajes por día entre cada par de estaciones (sin contar los que vuelven a la misma)."""
    trips = {}
    for i, out in departures.items():
        if out <= 0 or i not in points:
            continue
        weights = {}
        for j, incoming in arrivals.items():
            if j == i or incoming <= 0 or j not in points:
                continue
            (x1, y1), (x2, y2) = points[i], points[j]
            meters = math.hypot((x1 - x2) * M_LON, (y1 - y2) * M_LAT)
            weights[j] = incoming * math.exp(-meters / distance)
        total = sum(weights.values())
        for j, w in weights.items():
            trips[(i, j)] = out * w / total
    return trips


def assign(graph: Graph, origin: int, demand: dict[int, float], flow: list[float]) -> None:
    """Manda los viajes desde `origin` por el camino más corto y suma su cantidad en cada cuadra."""
    dist = {origin: 0.0}
    via: dict[int, tuple[int, int]] = {}  # nodo -> (cuadra, nodo anterior)
    order = []
    queue = [(0.0, origin)]
    done = set()
    while queue:
        d, node = heapq.heappop(queue)
        if node in done:
            continue
        done.add(node)
        order.append(node)
        for edge, nxt in graph.out[node]:
            nd = d + graph.cost(edge)
            if nd < dist.get(nxt, math.inf):
                dist[nxt] = nd
                via[nxt] = (edge, node)
                heapq.heappush(queue, (nd, nxt))
    # Del más lejano al más cercano: cada nodo le pasa a su anterior los viajes que lo atraviesan.
    through = defaultdict(float, {node: amount for node, amount in demand.items() if node in done})
    for node in reversed(order):
        if node == origin or through[node] == 0:
            continue
        edge, previous = via[node]
        flow[edge] += through[node]
        through[previous] += through[node]


def edge_flows(
    graph: Graph, at: dict[int, int], trips: dict[tuple[int, int], float]
) -> list[float]:
    """Viajes por día que pasan por cada cuadra. `at`: estación -> esquina del grafo."""
    flow = [0.0] * len(graph.edges)
    by_origin: dict[int, dict[int, float]] = defaultdict(lambda: defaultdict(float))
    for (i, j), amount in trips.items():
        if at[i] != at[j]:
            by_origin[at[i]][at[j]] += amount
    for origin, demand in by_origin.items():
        assign(graph, origin, demand, flow)
    return flow


def corridors(
    graph: Graph, flow: list[float], min_flow: float, min_meters: float | None = None
) -> list[dict]:
    """Tramos seguidos de una misma calle sin ciclovía con al menos `min_flow` viajes por día."""
    by_street: dict[int, list[int]] = defaultdict(list)
    for i, (_, _, _, _, _, name, _) in enumerate(graph.edges):
        if not graph.lane[i] and name >= 0 and flow[i] >= min_flow:
            by_street[name].append(i)
    result = []
    for name, edges in by_street.items():
        # Componentes conexas de las cuadras de esa calle; las esquinas a menos de
        # SAME_STREET_METERS se tocan, así las dos manos de un bulevar quedan juntas.
        touching: dict[int, list[int]] = defaultdict(list)
        for e in edges:
            a, b = graph.edges[e][0], graph.edges[e][1]
            touching[a].append(e)
            touching[b].append(e)
        corners = list(touching)
        for k, a in enumerate(corners):
            for b in corners[k + 1 :]:
                if math.dist(_xy(graph.nodes[a]), _xy(graph.nodes[b])) <= SAME_STREET_METERS:
                    touching[a] += [e for e in touching[b] if e not in touching[a]]
                    touching[b] += [e for e in touching[a] if e not in touching[b]]
        seen: set[int] = set()
        for start in edges:
            if start in seen:
                continue
            group, stack = [], [start]
            seen.add(start)
            while stack:
                e = stack.pop()
                group.append(e)
                for node in graph.edges[e][:2]:
                    for other in touching[node]:
                        if other not in seen:
                            seen.add(other)
                            stack.append(other)
            meters = street_length(graph, group)
            if meters < (MIN_CORRIDOR_METERS if min_meters is None else min_meters):
                continue
            km_trips = sum(graph.edges[e][2] * flow[e] for e in group) / 1000
            result.append(
                {
                    "name": graph.names[name],
                    "edges": sorted(group),
                    "meters": round(meters),
                    "tripsPerDay": round(km_trips * 1000 / meters),
                    "kmPerDay": round(km_trips, 1),
                }
            )
    result.sort(key=lambda c: -c["kmPerDay"])
    return result


def street_length(graph: Graph, group: list[int]) -> float:
    """Largo del corredor a lo largo de la calle: con dos manos, la más larga, no la suma."""
    pieces: list[float] = []
    seen: set[int] = set()
    by_node: dict[int, list[int]] = defaultdict(list)
    for e in group:
        for node in graph.edges[e][:2]:
            by_node[node].append(e)
    for start in group:
        if start in seen:
            continue
        stack, total = [start], 0.0
        seen.add(start)
        while stack:
            e = stack.pop()
            total += graph.edges[e][2]
            for node in graph.edges[e][:2]:
                for other in by_node[node]:
                    if other not in seen:
                        seen.add(other)
                        stack.append(other)
        pieces.append(total)
    # Piezas sueltas de una misma mano (cortadas por una plaza, por ejemplo) se suman; se
    # aproxima tomando la mitad del total cuando hay dos manos parecidas.
    pieces.sort(reverse=True)
    if len(pieces) >= 2 and pieces[1] >= 0.5 * pieces[0]:
        return sum(pieces) / 2
    return sum(pieces)


def between(graph: Graph, corridor: dict) -> list[str]:
    """Las calles que cruzan en los extremos del corredor ("entre X e Y").

    De los extremos (esquinas con una sola cuadra del corredor; con dos manos hay cuatro) se toman
    los dos más alejados entre sí que tienen nombres distintos.
    """
    edges = set(corridor["edges"])
    count: dict[int, int] = defaultdict(int)
    for e in edges:
        for node in graph.edges[e][:2]:
            count[node] += 1
    own = graph.edges[next(iter(edges))][5]
    crossing: dict[int, set[int]] = defaultdict(set)
    for i, edge in enumerate(graph.edges):
        for node in edge[:2]:
            if count.get(node) == 1 and edge[5] not in (-1, own) and i not in edges:
                crossing[node].add(edge[5])
    ends = [(node, graph.names[min(crossing[node])] if crossing[node] else "") for node in count]
    ends = [(node, name) for node, name in ends if count[node] == 1]
    pairs = [
        (math.dist(_xy(graph.nodes[a]), _xy(graph.nodes[b])), x, y)
        for k, (a, x) in enumerate(ends)
        for b, y in ends[k + 1 :]
    ]
    named = [p for p in pairs if p[1] and p[2] and p[1] != p[2]]
    if not (named or pairs):
        return ["", ""]
    _, first, second = max(named or pairs)
    return [first, second]


def geometry(graph: Graph, edges: list[int]) -> list[list[list[float]]]:
    lines = []
    for e in edges:
        a, b, *_rest, middle = graph.edges[e]
        points = [list(graph.nodes[a])]
        points += [middle[k : k + 2] for k in range(0, len(middle), 2)]
        points.append(list(graph.nodes[b]))
        lines.append(points)
    return lines


def analyze(graph: Graph, stations: dict[int, tuple[float, float]], activity: dict) -> dict:
    departures = {int(k): v["departures"] for k, v in activity["stations"].items()}
    arrivals = {int(k): v["arrivals"] for k, v in activity["stations"].items()}
    points = {s: p for s, p in stations.items() if s in departures}
    at = {s: graph.nearest(*p) for s, p in points.items()}

    results = {}
    for distance in DISTANCES:
        trips = gravity(points, departures, arrivals, distance)
        flow = edge_flows(graph, at, trips)
        results[distance] = (trips, flow)

    trips, flow = results[MAIN_DISTANCE]
    total_km = sum(graph.edges[e][2] * f for e, f in enumerate(flow)) / 1000
    lane_km = sum(graph.edges[e][2] * f for e, f in enumerate(flow) if graph.lane[e]) / 1000
    min_flow = max(flow) * 0.05 if flow else 0
    main = corridors(graph, flow, min_flow)[:TOP]
    # Robustez: si con otras distancias típicas de viaje el corredor sigue entre los primeros.
    others = [
        {e for c in corridors(graph, f, max(f) * 0.05)[: TOP * 2] for e in c["edges"]}
        for d, (_, f) in results.items()
        if d != MAIN_DISTANCE
    ]
    out = []
    for rank, corridor in enumerate(main, 1):
        edges = set(corridor["edges"])
        out.append(
            {
                "rank": rank,
                "name": corridor["name"],
                "between": between(graph, corridor),
                "meters": corridor["meters"],
                "tripsPerDay": corridor["tripsPerDay"],
                "kmPerDay": corridor["kmPerDay"],
                "robust": all(len(edges & other) >= len(edges) / 2 for other in others),
                "lines": geometry(graph, corridor["edges"]),
            }
        )
    return {
        "generatedAt": datetime.now(UTC).strftime(STAMP),
        "activityFrom": activity.get("from"),
        "activityTo": activity.get("to"),
        "tripLengthMeters": MAIN_DISTANCE,
        "testedTripLengths": list(DISTANCES),
        "tripsPerDay": round(sum(trips.values())),
        "kmPerDay": round(total_km),
        "laneShare": round(lane_km / total_km, 3) if total_km else None,
        "corridors": out,
    }


def load_stations(data_dir: Path) -> dict[int, tuple[float, float]]:
    with (data_dir / "stations.csv").open(newline="") as f:
        return {int(r["station_id"]): (float(r["lon"]), float(r["lat"])) for r in csv.DictReader(f)}


def write_corridors(data_dir: Path) -> dict | None:
    try:
        graph = Graph.from_json(json.loads((data_dir / "calles.json").read_text()))
        activity = json.loads((data_dir / "derived" / "activity.json").read_text())
    except (OSError, ValueError, KeyError):
        return None
    report = analyze(graph, load_stations(data_dir), activity)
    out = data_dir / "derived" / "corredores.json"
    out.write_text(json.dumps(report, separators=(",", ":"), ensure_ascii=False) + "\n")
    return report


def main() -> None:
    args = sys.argv[1:]
    data_dir = Path(__file__).resolve().parents[2] / "data"
    if "--datos" in args:
        data_dir = Path(args[args.index("--datos") + 1])
    report = write_corridors(data_dir)
    if report is None:
        print("Faltan calles.json o activity.json")
        return
    print(
        f"≈{report['tripsPerDay']} viajes/día · {report['kmPerDay']} km/día · "
        f"{report['laneShare']:.0%} por ciclovía"
    )
    for c in report["corridors"]:
        mark = "" if c["robust"] else " (depende de la distancia supuesta)"
        print(
            f"{c['rank']:2}. {c['name']} entre {' y '.join(c['between'])}: {c['meters']} m, "
            f"~{c['tripsPerDay']} viajes/día, {c['kmPerDay']} km/día{mark}"
        )


if __name__ == "__main__":
    main()
