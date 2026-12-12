import json
from datetime import UTC, datetime

import pytest

from mibici import clima

# Respuesta con la forma documentada de Open-Meteo (hourly con listas paralelas, horas en GMT).
# Cruza un cambio de mes para probar los archivos mensuales.
PAYLOAD = {
    "latitude": -32.95,
    "longitude": -60.65,
    "timezone": "GMT",
    "hourly_units": {"time": "iso8601", "temperature_2m": "°C", "precipitation": "mm"},
    "hourly": {
        "time": ["2026-11-30T22:00", "2026-11-30T23:00", "2026-12-01T00:00", "2026-12-01T01:00"],
        "temperature_2m": [24.1, 23.5, None, 21.0],
        "apparent_temperature": [25.0, 24.2, None, 21.4],
        "precipitation": [0.0, 1.2, None, 0.0],
        "weather_code": [1, 61, None, 3],
        "wind_speed_10m": [12.3, 15.0, None, 8.1],
        "relative_humidity_2m": [60, 75, None, 80],
    },
}


def test_parse_pasa_a_utc_y_descarta_horas_vacias():
    rows = clima.parse_hourly(PAYLOAD)
    assert [r["time"] for r in rows] == [
        "2026-11-30T22:00:00Z",
        "2026-11-30T23:00:00Z",
        "2026-12-01T01:00:00Z",
    ]
    assert rows[1]["precipitation"] == "1.2"
    assert rows[1]["weather_code"] == "61"


def test_variable_que_no_vino_queda_vacia():
    payload = json.loads(json.dumps(PAYLOAD))
    del payload["hourly"]["wind_speed_10m"]
    assert clima.parse_hourly(payload)[0]["wind_speed"] == ""


def test_error_de_open_meteo():
    with pytest.raises(RuntimeError, match="limit"):
        clima.parse_hourly({"error": True, "reason": "Daily API request limit exceeded"})


def test_historial_por_mes_pisa_horas_repetidas(tmp_path):
    rows = clima.parse_hourly(PAYLOAD)
    changed = clima.store_history(tmp_path, rows)
    assert [p.name for p in changed] == ["2026-11.csv", "2026-12.csv"]
    assert clima.store_history(tmp_path, rows) == []  # sin cambios, no reescribe

    corrected = [{**rows[1], "precipitation": "2.0"}]
    assert [p.name for p in clima.store_history(tmp_path, corrected)] == ["2026-11.csv"]
    weather = clima.load_weather(tmp_path)
    assert len(weather) == 3
    assert weather[datetime(2026, 11, 30, 23, tzinfo=UTC)]["precipitation"] == 2.0


def test_actualizacion_separa_lo_pasado_del_pronostico(tmp_path, monkeypatch):
    monkeypatch.setattr(clima, "fetch_recent", lambda: clima.parse_hourly(PAYLOAD))
    now = datetime(2026, 11, 30, 23, 30, tzinfo=UTC)
    clima.update_weather(tmp_path, now)

    history = clima.load_weather(tmp_path)
    assert sorted(history) == [
        datetime(2026, 11, 30, 22, tzinfo=UTC),
        datetime(2026, 11, 30, 23, tzinfo=UTC),
    ]
    forecast = json.loads((tmp_path / "derived" / "clima_pronostico.json").read_text())
    assert [h["time"] for h in forecast["hours"]] == ["2026-12-01T01:00:00Z"]
    assert "Open-Meteo" in forecast["source"]


def test_pedido_a_la_api(monkeypatch):
    seen = {}

    class Response:
        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def read(self):
            return json.dumps(PAYLOAD).encode()

    def fake_urlopen(request, timeout):
        seen["url"] = request.full_url
        return Response()

    monkeypatch.setattr(clima.urllib.request, "urlopen", fake_urlopen)
    rows = clima.fetch_archive(datetime(2026, 11, 30).date(), datetime(2026, 12, 1).date())
    assert len(rows) == 3
    assert seen["url"].startswith(clima.ARCHIVE_URL)
    assert "start_date=2026-11-30" in seen["url"] and "timezone=GMT" in seen["url"]
    assert "precipitation" in seen["url"]
