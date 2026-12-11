#!/usr/bin/env python3
"""Génère une base fictive « DemoTrack » avec suppressions restées dans le WAL."""
import argparse
import shutil
import sqlite3
import tempfile
from pathlib import Path

RELATIVE = Path("data/data/org.example.demotrack/databases/locations.db")


def blob(provider, satellites):
    name = provider.encode()
    return bytes([0x0A, len(name)]) + name + bytes([0x10, satellites])


def make(destination):
    target = Path(destination) / RELATIVE
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        raise FileExistsError(f"{target} existe déjà.")
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / "locations.db"
        db = sqlite3.connect(source)
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("PRAGMA wal_autocheckpoint=0")
        db.execute("PRAGMA secure_delete=OFF")
        db.execute("CREATE TABLE positions (id INTEGER PRIMARY KEY, ts_ms INTEGER, latitude REAL,"
                   " longitude REAL, accuracy REAL, note TEXT, meta BLOB)")
        start = 1790000000000  # horodatage fictif
        for i in range(6):
            db.execute("INSERT INTO positions VALUES (?,?,?,?,?,?,?)",
                       (i + 1, start + i * 600000, 46.2000 + i * 0.0012, 6.1400 + i * 0.0017,
                        8.0 + i, f"point fictif {i + 1}", blob("gps", 7 + i)))
        db.commit()
        db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        db.execute("DELETE FROM positions WHERE id IN (3, 4)")
        db.commit()
        db.execute("UPDATE positions SET note = 'note modifiée' WHERE id = 2")
        db.commit()
        db.execute("INSERT INTO positions VALUES (7, ?, 46.2090, 6.1530, 5.0, 'ajouté puis effacé', ?)",
                   (start + 3600000, blob("network", 0)))
        db.commit()
        db.execute("DELETE FROM positions WHERE id = 7")
        db.commit()
        # copie avant fermeture : la fermeture ferait un checkpoint
        shutil.copyfile(source, target)
        shutil.copyfile(f"{source}-wal", f"{target}-wal")
        db.close()
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", nargs="?", default="demo")
    print(make(parser.parse_args().destination))
