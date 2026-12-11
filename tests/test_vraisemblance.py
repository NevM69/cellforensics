import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
import vraisemblance as v  # noqa: E402


class Lambert93Test(unittest.TestCase):
    def test_origine_et_aller_retour(self):
        x, y = v.to_l93(46.5, 3.0)
        self.assertAlmostEqual(x, 700000, 3)
        self.assertAlmostEqual(y, 6600000, 3)
        lat, lon = v.to_wgs84(*v.to_l93(43.2965, 5.3698))
        self.assertAlmostEqual(lat, 43.2965, 8)
        self.assertAlmostEqual(lon, 5.3698, 8)


class GrilleTest(unittest.TestCase):
    def test_exemple(self):
        grid = v.compute_grid(v.read_sites(ROOT / "docs" / "exemple_sites.csv"), size=101)
        geojson = v.to_geojson(grid)
        areas = [f["properties"]["surface_km2"] for f in geojson["features"][:3]]
        self.assertEqual(areas, sorted(areas))
        lon, lat = geojson["features"][3]["geometry"]["coordinates"]
        self.assertAlmostEqual(lat, 46.2027, delta=0.002)
        self.assertAlmostEqual(lon, 6.1473, delta=0.003)

    def test_refus(self):
        with self.assertRaises(ValueError):
            v.compute_grid([])


if __name__ == "__main__":
    unittest.main()
