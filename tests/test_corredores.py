import math

from mibici.corredores import Graph, analyze, between, corridors, edge_flows, gravity

# Cuadrícula de 3 x 3 esquinas, cuadras de ~100 m. Nodo (fila, col) = fila * 3 + col.
STEP = 100 / 93_400  # grados de longitud para 100 m


def grid(lanes=(), oneway=(), extra=()):
    """`extra`: cuadras de más (punto, punto, ciclovía, calle), con puntos nuevos (lon, lat)."""
    nodes = [(-60.6 + c * STEP, -32.9 - r * 100 / 110_900) for r in range(3) for c in range(3)]
    names = ["Fila 0", "Fila 1", "Fila 2", "Col 0", "Col 1", "Col 2"]
    edges = []
    for r in range(3):
        for c in range(2):
            a, b = r * 3 + c, r * 3 + c + 1
            edges.append([a, b, 100.0, int((a, b) in oneway), int((a, b) in lanes), r, []])
    for c in range(3):
        for r in range(2):
            a, b = r * 3 + c, (r + 1) * 3 + c
            edges.append([a, b, 100.0, int((a, b) in oneway), int((a, b) in lanes), 3 + c, []])
    for p, q, lane, name in extra:
        nodes += [p, q]
        edges.append([len(nodes) - 2, len(nodes) - 1, 200.0, 0, lane, name, []])
    return Graph.from_json({"nodes": nodes, "names": names, "edges": edges})


def edge(graph, a, b):
    return next(i for i, e in enumerate(graph.edges) if e[:2] == [a, b])


def test_gravedad_reparte_las_salidas():
    points = {1: (0.0, 0.0), 2: (0.0, 0.01), 3: (0.0, 0.05)}
    trips = gravity(points, {1: 10.0}, {2: 1.0, 3: 1.0, 1: 5.0}, 2000)
    assert math.isclose(sum(trips.values()), 10.0)
    assert (1, 1) not in trips  # los que vuelven a la misma estación no cuentan
    assert trips[(1, 2)] > trips[(1, 3)]  # la más cercana se lleva más


def test_camino_mas_corto_y_manos_unicas():
    graph = grid()
    flow = edge_flows(graph, {1: 0, 2: 2}, {(1, 2): 6.0})
    # De 0 a 2 por la fila 0: 0-1 y 1-2.
    assert flow[edge(graph, 0, 1)] == flow[edge(graph, 1, 2)] == 6.0
    assert sum(flow) == 12.0
    # Al revés con la fila 0 de mano única (0→1→2): tiene que rodear por la fila 1.
    graph = grid(oneway={(0, 1), (1, 2)})
    flow = edge_flows(graph, {1: 2, 2: 0}, {(1, 2): 6.0})
    assert flow[edge(graph, 0, 1)] == 0 and sum(flow) == 6.0 * 4


def test_prefiere_la_ciclovia_si_no_es_mucho_mas_larga():
    # De 0 a 4: dos caminos de 200 m; el que tiene ciclovía en sus dos cuadras gana.
    graph = grid(lanes={(0, 3), (3, 4)})
    flow = edge_flows(graph, {1: 0, 2: 4}, {(1, 2): 1.0})
    assert flow[edge(graph, 0, 3)] == 1.0 and flow[edge(graph, 0, 1)] == 0


def test_corredores_por_calle_sin_ciclovia():
    graph = grid(lanes={(3, 4)})
    flow = [0.0] * len(graph.edges)
    for a, b in [(3, 4), (4, 5), (0, 1), (1, 2)]:
        flow[edge(graph, a, b)] = 10.0
    found = corridors(graph, flow, min_flow=5, min_meters=150)
    assert [c["name"] for c in found] == ["Fila 0"]  # Fila 1 tiene solo 100 m sin ciclovía
    assert found[0]["meters"] == 200 and found[0]["tripsPerDay"] == 10
    assert between(graph, found[0]) == ["Col 0", "Col 2"]


def test_analisis_completo(monkeypatch):
    monkeypatch.setattr("mibici.corredores.MIN_CORRIDOR_METERS", 150)
    graph = grid()
    # Tres estaciones en las esquinas 0, 2 y 8, ubicadas por coordenadas.
    stations = {s: graph.nodes[n] for s, n in {1: 0, 2: 2, 3: 8}.items()}
    activity = {
        "stations": {
            "1": {"departures": 50, "arrivals": 10},
            "2": {"departures": 10, "arrivals": 50},
            "3": {"departures": 5, "arrivals": 5},
        }
    }
    report = analyze(graph, stations, activity)
    assert report["tripsPerDay"] == 65 and report["laneShare"] == 0
    first = report["corridors"][0]
    assert first["rank"] == 1 and first["lines"] and isinstance(first["robust"], bool)


NORTH = 100 / 110_900  # grados de latitud para 100 m


def test_ciclovia_paralela_cubre_la_calle():
    # Una ciclovía dibujada aparte, 15 m al norte de la fila 0, a lo largo de sus dos cuadras.
    y = -32.9 + 0.15 * NORTH
    graph = grid(extra=[((-60.6, y), (-60.6 + 2 * STEP, y), 1, -1)])
    assert graph.lane[edge(graph, 0, 1)] == graph.lane[edge(graph, 1, 2)] == 1
    # Las cuadras que la cruzan (columnas) y la fila 1, a 100 m, no.
    assert graph.lane[edge(graph, 0, 3)] == graph.lane[edge(graph, 3, 4)] == 0


def test_las_dos_manos_de_un_bulevar_son_un_corredor():
    # Otra mano de "Fila 0" 40 m al norte, con el mismo nombre (calle 0) y sin ciclovía.
    y = -32.9 + 0.4 * NORTH
    graph = grid(extra=[((-60.6, y), (-60.6 + 2 * STEP, y), 0, 0)])
    flow = [0.0] * len(graph.edges)
    for e in (edge(graph, 0, 1), edge(graph, 1, 2), len(graph.edges) - 1):
        flow[e] = 10.0
    found = corridors(graph, flow, min_flow=5, min_meters=150)
    assert len(found) == 1
    assert found[0]["meters"] == 200  # el largo de la calle, no la suma de las dos manos
    assert found[0]["kmPerDay"] == 4.0
