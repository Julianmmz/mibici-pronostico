from mibici.feriados import load_holidays, merge, parse_year, read_csv, write_csv

PAYLOAD = [
    {"fecha": "2026-12-25", "tipo": "inamovible", "nombre": "Navidad"},
    {"fecha": "2026-12-07", "tipo": "puente", "nombre": "Puente turístico no laborable "},
]


def test_parse_ordena_y_limpia():
    rows = parse_year(PAYLOAD)
    assert [r["fecha"] for r in rows] == ["2026-12-07", "2026-12-25"]
    assert rows[0]["nombre"] == "Puente turístico no laborable"


def test_merge_reemplaza_solo_los_anios_bajados():
    current = [
        {"fecha": "2025-12-25", "tipo": "inamovible", "nombre": "Navidad"},
        {"fecha": "2026-11-20", "tipo": "trasladable", "nombre": "Viejo"},
    ]
    merged = merge(current, {2026: parse_year(PAYLOAD)})
    assert [r["fecha"] for r in merged] == ["2025-12-25", "2026-12-07", "2026-12-25"]


def test_escribe_solo_si_cambia_y_se_puede_leer(tmp_path):
    path = tmp_path / "feriados.csv"
    rows = parse_year(PAYLOAD)
    assert write_csv(path, rows) is True
    assert write_csv(path, rows) is False
    assert read_csv(path) == rows
    holidays = load_holidays(tmp_path)
    assert {d.isoformat(): n for d, n in holidays.items()}["2026-12-25"] == "Navidad"


def test_sin_archivo_no_hay_feriados(tmp_path):
    assert load_holidays(tmp_path) == {}
