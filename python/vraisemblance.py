#!/usr/bin/env python3
"""Grille de vraisemblance TA + azimut + RSRP en Lambert-93, contours GeoJSON pour QGIS.

Même modèle que l'application web (js/geo.js), sans dépendance. Entrée : un CSV
avec les colonnes lat, lon, tech (GSM/LTE/NR), mu, ta, azimuth, hpbw, rsrp ;
la première ligne est de préférence la cellule serveuse. Le Lambert-93 n'est
défini que pour la France métropolitaine.
"""
import argparse
import csv
import json
import math
import sys
from datetime import datetime, timezone

C = 299792458.0
TA_MAX = {"GSM": 63, "LTE": 1282, "NR": 3846}

# Lambert-93 (EPSG:2154) : conique conforme sécante sur l'ellipsoïde GRS80
_A, _F = 6378137.0, 1 / 298.257222101
_E = math.sqrt(2 * _F - _F * _F)
_LON0 = math.radians(3.0)


def _m(phi):
    return math.cos(phi) / math.sqrt(1 - (_E * math.sin(phi)) ** 2)


def _t(phi):
    es = _E * math.sin(phi)
    return math.tan(math.pi / 4 - phi / 2) / ((1 - es) / (1 + es)) ** (_E / 2)


_P1, _P2, _P0 = math.radians(49.0), math.radians(44.0), math.radians(46.5)
_N = (math.log(_m(_P1)) - math.log(_m(_P2))) / (math.log(_t(_P1)) - math.log(_t(_P2)))
_K = _m(_P1) / (_N * _t(_P1) ** _N)
_RHO0 = _A * _K * _t(_P0) ** _N


def to_l93(lat, lon):
    rho = _A * _K * _t(math.radians(lat)) ** _N
    theta = _N * (math.radians(lon) - _LON0)
    return 700000.0 + rho * math.sin(theta), 6600000.0 + _RHO0 - rho * math.cos(theta)


def to_wgs84(x, y):
    dx, dy = x - 700000.0, _RHO0 - (y - 6600000.0)
    t = (math.hypot(dx, dy) / (_A * _K)) ** (1 / _N)
    phi = math.pi / 2 - 2 * math.atan(t)
    for _ in range(8):
        es = _E * math.sin(phi)
        phi = math.pi / 2 - 2 * math.atan(t * ((1 - es) / (1 + es)) ** (_E / 2))
    return math.degrees(phi), math.degrees(math.atan2(dx, dy) / _N + _LON0)


def ta_step(tech, mu=0):
    if tech == "GSM":
        return C * (48 / 13) * 1e-6 / 2
    if tech == "LTE":
        return C * (16 / 30.72e6) / 2
    if tech == "NR":
        return ta_step("LTE") / 2 ** mu
    raise ValueError(f"Technologie inconnue : {tech}")


def read_sites(path):
    with open(path, newline="", encoding="utf-8-sig") as handle:
        text = handle.read()
    delimiter = ";" if text.split("\n", 1)[0].count(";") else ","
    sites = []
    for line, row in enumerate(csv.DictReader(text.splitlines(), delimiter=delimiter), 2):
        row = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k}

        def number(key, default=None):
            if not row.get(key):
                return default
            value = float(row[key].replace(",", ".") if delimiter == ";" else row[key])
            if not math.isfinite(value):
                raise ValueError(f"ligne {line} : {key} invalide")
            return value

        site = {"lat": number("lat"), "lon": number("lon"), "tech": row.get("tech", "").upper() or "LTE",
                "mu": int(number("mu", 0)), "ta": number("ta"), "azimuth": number("azimuth"),
                "hpbw": number("hpbw", 65.0), "rsrp": number("rsrp")}
        if site["lat"] is None or site["lon"] is None or not (-90 <= site["lat"] <= 90 and -180 <= site["lon"] <= 180):
            raise ValueError(f"ligne {line} : latitude et longitude obligatoires et valides")
        if site["tech"] not in TA_MAX:
            raise ValueError(f"ligne {line} : technologie inconnue")
        if site["ta"] is not None and not (site["ta"].is_integer() and 0 <= site["ta"] <= TA_MAX[site["tech"]]):
            raise ValueError(f"ligne {line} : TA hors plage")
        sites.append(site)
    return sites


def angle_diff(a, b):
    return (a - b + 180) % 360 - 180


def compute_grid(sites, size=301, n_pl=3.5, sigma_rsrp=8.0, sigma_az=12.0, nlos=3.0, radius=None):
    if not sites:
        raise ValueError("Aucun site.")
    if not any(s["ta"] is not None or s["azimuth"] is not None for s in sites) and sum(s["rsrp"] is not None for s in sites) < 2:
        raise ValueError("Aucune contrainte exploitable.")
    ox, oy = to_l93(sites[0]["lat"], sites[0]["lon"])
    pts = []
    for s in sites:
        x, y = to_l93(s["lat"], s["lon"])
        ring = None
        if s["ta"] is not None:
            step = ta_step(s["tech"], s["mu"])
            ring = (max(0.0, (s["ta"] - 0.5) * step), (s["ta"] + 0.5) * step, step)
        pts.append(dict(s, x=x - ox, y=y - oy, ring=ring))
    if not radius:
        bounded = [math.hypot(p["x"], p["y"]) + p["ring"][1] + 3 * p["ring"][2] for p in pts if p["ring"]]
        radius = min(bounded) if bounded else max(math.hypot(p["x"], p["y"]) + 3000 for p in pts)
        radius = min(max(radius, 300), 320000)
    cell = 2 * radius / size
    with_rsrp = [p for p in pts if p["rsrp"] is not None]
    any_ring = any(p["ring"] for p in pts)
    log_l = []
    for j in range(size):
        y = -radius + (j + 0.5) * cell
        for i in range(size):
            x = -radius + (i + 0.5) * cell
            value = 0.0
            for p in pts:
                dx, dy = x - p["x"], y - p["y"]
                if p["ring"]:
                    low, high, step = p["ring"]
                    r, sig = math.hypot(dx, dy), max(step / 2, cell)
                    if r > high:
                        value -= 0.5 * ((r - high) / sig) ** 2
                    elif r < low:
                        value -= 0.5 * ((low - r) / (sig * nlos)) ** 2
                if p["azimuth"] is not None and (p["ring"] or (not any_ring and len(with_rsrp) < 2)):
                    off = abs(angle_diff(math.degrees(math.atan2(dx, dy)) % 360, p["azimuth"])) - p["hpbw"] / 2
                    if off > 0:
                        value -= 0.5 * (off / sigma_az) ** 2
            if len(with_rsrp) >= 2:
                residuals = []
                for p in with_rsrp:
                    dx, dy = x - p["x"], y - p["y"]
                    model = -10 * n_pl * math.log10(max(math.hypot(dx, dy), 10))
                    if p["azimuth"] is not None:
                        off = angle_diff(math.degrees(math.atan2(dx, dy)) % 360, p["azimuth"])
                        model -= min(12 * (off / p["hpbw"]) ** 2, 30)
                    residuals.append(p["rsrp"] - model)
                mean = sum(residuals) / len(residuals)
                value -= sum(0.5 * ((r - mean) / sigma_rsrp) ** 2 for r in residuals)
            log_l.append(value)
    best = max(log_l)
    prob = [math.exp(v - best) for v in log_l]
    total = sum(prob)
    return {"size": size, "cell": cell, "radius": radius, "origin": (ox, oy), "sites": pts,
            "prob": [p / total for p in prob], "best": log_l.index(best)}


def threshold(prob, level):
    total = 0.0
    for p in sorted(prob, reverse=True):
        total += p
        if total >= level:
            return p
    return 0.0


def trace_rings(grid, level_threshold):
    """Contours fermés des mailles retenues : extérieurs antihoraires, trous horaires."""
    n, prob = grid["size"], grid["prob"]

    def inside(i, j):
        return 0 <= i < n and 0 <= j < n and prob[j * n + i] >= level_threshold

    edges = {}
    for j in range(n):
        for i in range(n):
            if not inside(i, j):
                continue
            for outside, start, end in (((i, j - 1), (i, j), (i + 1, j)), ((i + 1, j), (i + 1, j), (i + 1, j + 1)),
                                        ((i, j + 1), (i + 1, j + 1), (i, j + 1)), ((i - 1, j), (i, j + 1), (i, j))):
                if not inside(*outside):
                    edges.setdefault(start, []).append(end)
    rings = []
    while edges:
        start = point = next(iter(edges))
        direction, ring = None, [start]
        while True:
            options = edges[point]
            pick = 0
            if len(options) > 1 and direction:
                for k, (bx, by) in enumerate(options):
                    if direction[0] * (by - point[1]) - direction[1] * (bx - point[0]) > 0:
                        pick = k
                        break
            following = options.pop(pick)
            if not options:
                del edges[point]
            direction = (following[0] - point[0], following[1] - point[1])
            point = following
            ring.append(point)
            if point == start:
                break
        core = ring[:-1]
        kept = [p for k, p in enumerate(core)
                if (p[0] - core[k - 1][0]) * (core[(k + 1) % len(core)][1] - p[1])
                != (p[1] - core[k - 1][1]) * (core[(k + 1) % len(core)][0] - p[0])]
        rings.append(kept + kept[:1])
    return rings


def signed_area(ring):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:])) / 2


def point_in_ring(point, ring):
    px, py, inside = point[0], point[1], False
    for (ax, ay), (bx, by) in zip(ring, ring[1:]):
        if (ay > py) != (by > py) and px < (bx - ax) * (py - ay) / (by - ay) + ax:
            inside = not inside
    return inside


def lonlat(grid, gx, gy):
    lat, lon = to_wgs84(grid["origin"][0] - grid["radius"] + gx * grid["cell"],
                        grid["origin"][1] - grid["radius"] + gy * grid["cell"])
    return [round(lon, 7), round(lat, 7)]


def to_geojson(grid, levels=(0.5, 0.9, 0.95)):
    features = []
    for level in levels:
        limit = threshold(grid["prob"], level)
        rings = trace_rings(grid, limit)
        polygons = [[r] for r in rings if signed_area(r) > 0]
        for hole in (r for r in rings if signed_area(r) < 0):
            a, b = hole[0], hole[1]
            dx, dy = (b[0] > a[0]) - (b[0] < a[0]), (b[1] > a[1]) - (b[1] < a[1])
            probe = (a[0] + dx * 0.5 + dy * 0.25, a[1] + dy * 0.5 - dx * 0.25)
            owners = sorted((p for p in polygons if point_in_ring(probe, p[0])), key=lambda p: signed_area(p[0]))
            if owners:
                owners[0].append(hole)
        area = sum(p >= limit for p in grid["prob"]) * grid["cell"] ** 2 / 1e6
        features.append({"type": "Feature", "properties": {"niveau": level, "surface_km2": round(area, 4)},
                         "geometry": {"type": "MultiPolygon",
                                      "coordinates": [[[lonlat(grid, *q) for q in r] for r in p] for p in polygons]}})
    n, best = grid["size"], grid["best"]
    gx, gy = best % n + 0.5, best // n + 0.5
    features.append({"type": "Feature", "properties": {
        "type": "pic",
        "l93_x": round(grid["origin"][0] - grid["radius"] + gx * grid["cell"], 1),
        "l93_y": round(grid["origin"][1] - grid["radius"] + gy * grid["cell"], 1)},
        "geometry": {"type": "Point", "coordinates": lonlat(grid, gx, gy)}})
    for index, s in enumerate(grid["sites"], 1):
        features.append({"type": "Feature", "properties": {"type": "site", "index": index, "ta": s["ta"], "rsrp": s["rsrp"]},
                         "geometry": {"type": "Point", "coordinates": [s["lon"], s["lat"]]}})
    return {"type": "FeatureCollection", "features": features,
            "metadata": {"genere_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"), "calcul": "EPSG:2154"}}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("csv")
    parser.add_argument("-o", "--out", default="zones.geojson")
    parser.add_argument("--size", type=int, default=301)
    parser.add_argument("--n", type=float, default=3.5, help="exposant d'affaiblissement")
    args = parser.parse_args()
    try:
        grid = compute_grid(read_sites(args.csv), size=args.size, n_pl=args.n)
    except (OSError, ValueError) as error:
        sys.exit(f"Erreur : {error}")
    with open(args.out, "w", encoding="utf-8") as handle:
        json.dump(to_geojson(grid), handle)
    print(f"Écrit : {args.out}")


if __name__ == "__main__":
    main()
