import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "android"))
import acquire  # noqa: E402
import make_demo  # noqa: E402
import sqlite_wal  # noqa: E402

FAKE_ADB = """#!/bin/sh
case "$1" in
  devices) printf 'List of devices attached\\nFICTIF01\\tdevice\\n';;
  version) echo 'Android Debug Bridge (simulation)';;
  -s) echo "sortie de $4";;
esac
"""


class WalTest(unittest.TestCase):
    def test_suppressions_et_versions(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = make_demo.make(tmp)
            before = db.read_bytes(), Path(f"{db}-wal").read_bytes()
            records = sqlite_wal.analyse(db)["enregistrements"]
            self.assertEqual(before, (db.read_bytes(), Path(f"{db}-wal").read_bytes()))
        by = lambda status: sorted(r["rowid"] for r in records if r["statut"] == status)
        self.assertEqual(by("supprimé"), [3, 4, 7])
        self.assertEqual(by("version antérieure"), [2])
        self.assertEqual(by("présent"), [1, 2, 5, 6])
        first = records[0]["valeurs"]
        self.assertEqual(first["id"], 1)
        self.assertEqual(first["meta"]["protobuf"], [{"champ": 1, "valeur": "gps"}, {"champ": 2, "valeur": 7}])

    def test_fichier_non_sqlite(self):
        with tempfile.NamedTemporaryFile() as handle:
            handle.write(b"x" * 200)
            handle.flush()
            with self.assertRaises(ValueError):
                sqlite_wal.analyse(handle.name)


@unittest.skipIf(os.name == "nt", "faux ADB en shell POSIX")
class AcquireTest(unittest.TestCase):
    def test_acquisition_simulee_puis_alteration(self):
        with tempfile.TemporaryDirectory() as tmp:
            adb = Path(tmp) / "adb"
            adb.write_text(FAKE_ADB)
            adb.chmod(adb.stat().st_mode | stat.S_IEXEC)
            out = Path(tmp) / "cas"
            manifest = acquire.acquire(out, (str(adb),))
            self.assertEqual(sum("sha256" in e for e in manifest["elements"]), len(acquire.COMMANDS))
            self.assertEqual(acquire.verify(out), [])
            (out / "getprop.txt").write_text("altéré")
            self.assertEqual(acquire.verify(out), ["modifié : getprop.txt"])
            with self.assertRaises(ValueError):
                acquire.acquire(out, (str(adb),))


if __name__ == "__main__":
    unittest.main()
