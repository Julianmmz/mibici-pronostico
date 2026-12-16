from datetime import UTC, datetime

from mibici.calles import build, oneway_for_bikes, rideable

NOW = datetime(2026, 12, 16, tzinfo=UTC)


def way(way_id, nodes, tags):
    # Nodo n en (lon, lat) = (-60.6 + n/1000, -32.9).
    return {
        "type": "way",
        "id": way_id,
        "nodes": nodes,
        "geometry": [{"lon": -60.6 + n / 1000, "lat": -32.9} for n in nodes],
        "tags": tags,
    }


def test_por_donde_se_anda_en_bici():
    assert rideable({"highway": "residential"})
    assert not rideable({"highway": "residential", "access": "private"})
    assert not rideable({"highway": "footway"})
    assert rideable({"highway": "footway", "bicycle": "designated"})
    assert not rideable({"highway": "service", "service": "parking_aisle"})


def test_sentido_para_bicis():
    assert oneway_for_bikes({"highway": "residential", "oneway": "yes"}) == 1
    assert oneway_for_bikes({"highway": "residential", "oneway": "-1"}) == -1
    assert (
        oneway_for_bikes({"highway": "residential", "oneway": "yes", "oneway:bicycle": "no"}) == 0
    )
    assert (
        oneway_for_bikes({"highway": "residential", "oneway": "yes", "cycleway": "opposite_lane"})
        == 0
    )
    assert oneway_for_bikes({"highway": "cycleway"}) == 0


def test_corta_las_calles_en_las_esquinas():
    payload = {
        "elements": [
            # Calle de 0 a 4 que cruza en el nodo 2 con otra (2-10), con ciclovía y mano única.
            way(1, [0, 1, 2, 3, 4], {"highway": "residential", "name": "Córdoba"}),
            way(2, [10, 2], {"highway": "tertiary", "oneway": "yes", "cycleway": "lane"}),
            way(3, [20, 21], {"highway": "footway"}),  # peatonal: no entra
        ]
    }
    graph = build(payload, NOW)
    assert graph["names"] == ["Córdoba"]
    assert len(graph["nodes"]) == 4  # 0, 2, 4 y 10
    edges = sorted(graph["edges"], key=lambda e: (e[5], e[0]))
    lane, first, second = edges  # la sin nombre (-1) queda primera
    assert lane[3:6] == [1, 2, -1]  # mano única, carril pintado, sin nombre
    assert first[5] == second[5] == 0
    assert first[2] == round(2 * 93.4, 1)  # dos milésimas de grado de longitud
    assert first[6] == [-60.599, -32.9]  # el nodo 1 queda como punto intermedio
