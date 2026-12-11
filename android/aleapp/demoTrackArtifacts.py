# Module ALEAPP : positions de l'application fictive « DemoTrack », avec les
# lignes supprimées retrouvées dans le WAL. Modèle à adapter à une vraie application.
__artifacts_v2__ = {
    "demotrack_positions": {
        "name": "DemoTrack Positions",
        "description": "Positions présentes, supprimées et antérieures (base + WAL), avec KML",
        "author": "CellForensics",
        "creation_date": "2026-12-11",
        "last_update_date": "2026-12-11",
        "requirements": "none",
        "category": "Locations & Maps",
        "notes": "Application de démonstration, données fictives.",
        "paths": ("*/org.example.demotrack/databases/locations.db*",),
        "output_types": ["html", "tsv", "lava", "timeline", "kml"],
        "artifact_icon": "map-pin",
    }
}

import datetime
import importlib.util
from pathlib import Path

from scripts.ilapfuncs import artifact_processor

_spec = importlib.util.spec_from_file_location("cf_sqlite_wal", Path(__file__).resolve().parent.parent / "sqlite_wal.py")
_wal = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_wal)


@artifact_processor
def demotrack_positions(context):
    headers = (("Timestamp", "datetime"), "Latitude", "Longitude", "Précision (m)", "Note", "Statut", "Provenance", "Row ID")
    rows, source = [], ""
    for found in map(str, context.get_files_found()):
        if not found.endswith("locations.db"):
            continue
        source = found
        for item in _wal.analyse(found)["enregistrements"]:
            if item["table"] != "positions":
                continue
            v = item["valeurs"]
            stamp = datetime.datetime.fromtimestamp(v["ts_ms"] / 1000, datetime.timezone.utc)
            rows.append((stamp, v["latitude"], v["longitude"], v["accuracy"], v["note"],
                         item["statut"], item["source"], item["rowid"]))
    return headers, rows, source
