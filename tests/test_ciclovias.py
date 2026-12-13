import json
from datetime import UTC, datetime

import pytest

from mibici import ciclovias

NOW = datetime(2026, 12, 13, 22, 0, tzinfo=UTC)


def way(id_, tags, coords):
    return {
        "type": "way",
        "id": id_,
        "tags": tags,
        "geometry": [{"lat": lat, "lon": lon} for lat, lon in coords],
    }


# Formato de Overpass con `out tags geom`.
PAYLOAD = {
    "elements": [
        way(
            3,
            {"highway": "cycleway", "name": "Ciclovía Oroño"},
            [(-32.95, -60.65), (-32.94, -60.65)],
        ),
        way(
            1,
            {"highway": "secondary", "cycleway:right": "lane"},
            [(-32.95, -60.64), (-32.95, -60.63)],
        ),
        way(
            2, {"highway": "footway", "bicycle": "designated"}, [(-32.94, -60.63), (-32.93, -60.63)]
        ),
        way(4, {"highway": "cycleway", "access": "no"}, [(-32.9, -60.6), (-32.8, -60.6)]),
        way(5, {"highway": "cycleway"}, [(-32.9, -60.6)]),
        {"type": "node", "id": 9, "lat": -32.9, "lon": -60.6},
    ]
}


@pytest.mark.parametrize(
    ("tags", "expected"),
    [
        ({"highway": "cycleway"}, "ciclovia"),
        ({"highway": "primary", "cycleway": "track"}, "ciclovia"),
        ({"highway": "primary", "cycleway:both": "lane"}, "carril"),
        ({"highway": "residential", "cycleway": "opposite_lane"}, "carril"),
        ({"highway": "path", "bicycle": "designated"}, "senda"),
        ({"highway": "cycleway", "access": "private"}, None),
        ({"highway": "residential"}, None),
    ],
)
def test_kind(tags, expected):
    assert ciclovias.kind(tags) == expected


def test_parse_arma_geojson_compacto():
    result = ciclovias.parse(PAYLOAD, NOW)
    assert result["generatedAt"] == "2026-12-13T22:00:00Z"
    # Ordenadas por id de OSM y solo con el tipo.
    assert [f["properties"] for f in result["features"]] == [
        {"tipo": "carril"},
        {"tipo": "senda"},
        {"tipo": "ciclovia"},
    ]
    assert result["features"][2]["geometry"]["coordinates"] == [[-60.65, -32.95], [-60.65, -32.94]]


def test_redondea_y_saca_puntos_repetidos():
    payload = {
        "elements": [
            way(
                1,
                {"highway": "cycleway"},
                [(-32.9, -60.6), (-32.900001, -60.600001), (-32.8, -60.6)],
            )
        ]
    }
    coords = ciclovias.parse(payload, NOW)["features"][0]["geometry"]["coordinates"]
    assert coords == [[-60.6, -32.9], [-60.6, -32.8]]


def test_update_guarda_y_no_pisa_con_respuesta_vacia(tmp_path, monkeypatch):
    monkeypatch.setattr(ciclovias, "fetch", lambda: PAYLOAD)
    assert ciclovias.update_bike_lanes(tmp_path, NOW) == 3
    saved = json.loads((tmp_path / "ciclovias.geojson").read_text())
    assert len(saved["features"]) == 3

    monkeypatch.setattr(ciclovias, "fetch", lambda: {"elements": []})
    with pytest.raises(RuntimeError):
        ciclovias.update_bike_lanes(tmp_path, NOW)
    assert len(json.loads((tmp_path / "ciclovias.geojson").read_text())["features"]) == 3


def test_query_usa_el_rectangulo_de_rosario():
    q = ciclovias.query()
    assert "(-33.05,-60.8,-32.86,-60.58)" in q
    assert "out tags geom;" in q


def test_simplify_saca_puntos_casi_alineados_y_conserva_las_esquinas():
    line = [[-60.65, -32.95], [-60.65001, -32.945], [-60.65, -32.94], [-60.64, -32.94]]
    # El segundo punto se aparta ~1 m de la recta: sobra. La esquina se queda.
    assert ciclovias.simplify(line) == [[-60.65, -32.95], [-60.65, -32.94], [-60.64, -32.94]]
    assert ciclovias.simplify(line[:2]) == line[:2]
