/* Moteur de géolocalisation : Timing Advance + azimut + RSRP -> grille de vraisemblance. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Geo = factory();
})(this, function () {
  'use strict';
  const C = 299792458;
  const R_EARTH = 6371008.8;
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;

  /* Pas de distance d'une unité de TA, en mètres (aller simple). */
  function taStep(tech, mu = 0) {
    if (tech === 'GSM') return (C * (48 / 13) * 1e-6) / 2;            // 1 période bit
    if (tech === 'LTE') return (C * (16 / 30.72e6)) / 2;              // 16 Ts
    if (tech === 'NR') return taStep('LTE') / 2 ** mu;                // 16*64*Tc/2^mu
    throw new Error('Technologie inconnue : ' + tech);
  }
  const TA_MAX = { GSM: 63, LTE: 1282, NR: 3846 };

  function taRing(tech, ta, mu = 0) {
    if (!Number.isInteger(ta) || ta < 0 || ta > TA_MAX[tech])
      throw new Error(`TA hors plage pour ${tech} (0 à ${TA_MAX[tech]})`);
    const step = taStep(tech, mu);
    return { min: Math.max(0, (ta - 0.5) * step), max: (ta + 0.5) * step, step };
  }

  /* Plan tangent local (équirectangulaire) : suffisant à l'échelle d'une cellule. */
  function projector(lat0, lon0) {
    const k = Math.cos(rad(lat0));
    return {
      toXY: (lat, lon) => [rad(lon - lon0) * k * R_EARTH, rad(lat - lat0) * R_EARTH],
      toLonLat: (x, y) => [lon0 + deg(x / (k * R_EARTH)), lat0 + deg(y / R_EARTH)],
    };
  }

  const bearing = (dx, dy) => (deg(Math.atan2(dx, dy)) + 360) % 360;
  const angleDiff = (a, b) => ((((a - b + 180) % 360) + 360) % 360) - 180;

  /* Diagramme horizontal 3GPP TR 36.814 : A = min(12 (phi/phi3dB)^2, 30) dB */
  const antennaLoss = (phi, hpbw) => Math.min(12 * (phi / hpbw) ** 2, 30);

  function validateSite(s, i) {
    const where = `Site ${i + 1}`;
    if (!(Math.abs(s.lat) <= 90) || !(Math.abs(s.lon) <= 180)) throw new Error(`${where} : coordonnées invalides`);
    if (s.azimuth != null && !(s.azimuth >= 0 && s.azimuth < 360)) throw new Error(`${where} : azimut attendu entre 0 et 359`);
    if (s.rsrp != null && !(s.rsrp >= -156 && s.rsrp <= -31)) throw new Error(`${where} : RSRP attendu entre -156 et -31 dBm`);
    if (s.ta != null) taRing(s.tech, s.ta, s.mu || 0);
  }

  /**
   * sites : [{lat, lon, azimuth?, hpbw?, tech, mu?, ta?, rsrp?}]
   * Le RSRP est exploité en DIFFÉRENTIEL entre sites : la puissance d'émission
   * commune, inconnue, s'élimine (il faut donc au moins deux mesures).
   */
  function computeGrid(sites, opts = {}) {
    if (!sites.length) throw new Error('Ajoutez au moins un site.');
    sites.forEach(validateSite);
    if (!sites.some((s) => s.ta != null || s.azimuth != null) && sites.filter((s) => s.rsrp != null).length < 2)
      throw new Error('Aucune contrainte : renseignez un TA, un azimut ou au moins deux RSRP.');

    const o = Object.assign({ size: 301, pathLossN: 3.5, sigmaRsrp: 8, sigmaAz: 12, nlosFactor: 3, radius: null }, opts);
    const proj = projector(sites[0].lat, sites[0].lon);
    const pts = sites.map((s) => {
      const [x, y] = proj.toXY(s.lat, s.lon);
      return Object.assign({}, s, { x, y, ring: s.ta != null ? taRing(s.tech, s.ta, s.mu || 0) : null });
    });

    let radius = o.radius;
    if (!radius) {
      radius = 0;
      for (const p of pts) {
        const reach = p.ring ? p.ring.max + 3 * p.ring.step : 3000;
        radius = Math.max(radius, Math.hypot(p.x, p.y) + reach);
      }
      // la cellule la plus contraignante borne la zone utile
      const bounded = pts.filter((p) => p.ring).map((p) => Math.hypot(p.x, p.y) + p.ring.max + 3 * p.ring.step);
      if (bounded.length) radius = Math.min(...bounded);
      radius = Math.min(Math.max(radius, 300), 320000);
    }

    const n = o.size;
    const cell = (2 * radius) / n;
    const logL = new Float64Array(n * n);
    const withRsrp = pts.filter((p) => p.rsrp != null);
    const res = new Float64Array(withRsrp.length);
    let best = -Infinity;

    for (let j = 0; j < n; j++) {
      const y = -radius + (j + 0.5) * cell;
      for (let i = 0; i < n; i++) {
        const x = -radius + (i + 0.5) * cell;
        let l = 0;
        for (const p of pts) {
          const dx = x - p.x, dy = y - p.y;
          const r = Math.hypot(dx, dy);
          if (p.ring) {
            // sigma au moins égal à la maille pour ne pas "manquer" un anneau étroit
            const sig = Math.max(p.ring.step / 2, cell);
            if (r > p.ring.max) l -= 0.5 * ((r - p.ring.max) / sig) ** 2;
            // côté intérieur plus permissif : les trajets multiples allongent le TA
            else if (r < p.ring.min) l -= 0.5 * ((p.ring.min - r) / (sig * o.nlosFactor)) ** 2;
          }
          // l'azimut n'est une contrainte dure que pour une cellule avec TA (serveuse)
          if (p.ring && p.azimuth != null) {
            const off = Math.abs(angleDiff(bearing(dx, dy), p.azimuth)) - (p.hpbw || 65) / 2;
            if (off > 0) l -= 0.5 * (off / o.sigmaAz) ** 2;
          }
        }
        if (withRsrp.length >= 2) {
          let mean = 0;
          for (let k = 0; k < withRsrp.length; k++) {
            const p = withRsrp[k];
            const dx = x - p.x, dy = y - p.y;
            let model = -10 * o.pathLossN * Math.log10(Math.max(Math.hypot(dx, dy), 10));
            if (p.azimuth != null) model -= antennaLoss(angleDiff(bearing(dx, dy), p.azimuth), p.hpbw || 65);
            res[k] = p.rsrp - model;
            mean += res[k];
          }
          mean /= withRsrp.length;
          for (let k = 0; k < withRsrp.length; k++) l -= 0.5 * ((res[k] - mean) / o.sigmaRsrp) ** 2;
        } else if (!pts.some((p) => p.ring)) {
          for (const p of pts) if (p.azimuth != null) {
            const off = Math.abs(angleDiff(bearing(x - p.x, y - p.y), p.azimuth)) - (p.hpbw || 65) / 2;
            if (off > 0) l -= 0.5 * (off / o.sigmaAz) ** 2;
          }
        }
        logL[j * n + i] = l;
        if (l > best) best = l;
      }
    }

    const prob = new Float64Array(n * n);
    let sum = 0, bestIdx = 0;
    for (let k = 0; k < prob.length; k++) {
      prob[k] = Math.exp(logL[k] - best);
      sum += prob[k];
      if (logL[k] === best) bestIdx = k;
    }
    for (let k = 0; k < prob.length; k++) prob[k] /= sum;
    return { n, cell, radius, prob, proj, sites: pts, bestIdx };
  }

  /* Seuil de la région de plus haute densité contenant la masse `level`. */
  function hdrThreshold(prob, level) {
    const sorted = Float64Array.from(prob).sort();
    let acc = 0;
    for (let k = sorted.length - 1; k >= 0; k--) {
      acc += sorted[k];
      if (acc >= level) return sorted[k];
    }
    return 0;
  }

  /* Contours des cellules >= seuil : anneaux fermés (extérieurs antihoraires, trous horaires). */
  function traceRings(g, thr) {
    const n = g.n, inside = (i, j) => i >= 0 && j >= 0 && i < n && j < n && g.prob[j * n + i] >= thr;
    const edges = new Map();
    const add = (ax, ay, bx, by) => {
      const key = ax + ',' + ay;
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push([bx, by]);
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (!inside(i, j)) continue;
      if (!inside(i, j - 1)) add(i, j, i + 1, j);
      if (!inside(i + 1, j)) add(i + 1, j, i + 1, j + 1);
      if (!inside(i, j + 1)) add(i + 1, j + 1, i, j + 1);
      if (!inside(i - 1, j)) add(i, j + 1, i, j);
    }
    const rings = [];
    while (edges.size) {
      const start = edges.keys().next().value;
      let [x, y] = start.split(',').map(Number);
      let dir = null;
      const ring = [[x, y]];
      for (;;) {
        const list = edges.get(x + ',' + y);
        // aux sommets partagés en diagonale, tourner à gauche garde les anneaux simples
        let pick = 0;
        if (list.length > 1 && dir) pick = Math.max(0, list.findIndex(([bx, by]) => dir[0] * (by - y) - dir[1] * (bx - x) > 0));
        const [[nx, ny]] = list.splice(pick, 1);
        if (!list.length) edges.delete(x + ',' + y);
        dir = [nx - x, ny - y];
        x = nx; y = ny;
        ring.push([x, y]);
        if (x + ',' + y === start) break;
      }
      // supprime les sommets colinéaires
      const s = ring.slice(0, -1);
      const out = s.filter((p, k) => {
        const a = s[(k - 1 + s.length) % s.length], b = s[(k + 1) % s.length];
        return (p[0] - a[0]) * (b[1] - p[1]) !== (p[1] - a[1]) * (b[0] - p[0]);
      });
      out.push(out[0]);
      rings.push(out);
    }
    return rings;
  }

  const signedArea = (r) => r.reduce((s, p, i) => (i ? s + r[i - 1][0] * p[1] - p[0] * r[i - 1][1] : 0), 0) / 2;

  function pointInRing([px, py], r) {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if (r[i][1] > py !== r[j][1] > py && px < ((r[j][0] - r[i][0]) * (py - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    return c;
  }

  function summary(g, level) {
    const thr = hdrThreshold(g.prob, level);
    let count = 0;
    for (const p of g.prob) if (p >= thr) count++;
    const i = g.bestIdx % g.n, j = Math.floor(g.bestIdx / g.n);
    const [lon, lat] = g.proj.toLonLat(-g.radius + (i + 0.5) * g.cell, -g.radius + (j + 0.5) * g.cell);
    return { threshold: thr, areaKm2: (count * g.cell * g.cell) / 1e6, peak: { lat, lon } };
  }

  /* GeoJSON RFC 7946 (WGS84) ; reprojetez en Lambert-93 dans QGIS si nécessaire. */
  function toGeoJSON(g, levels = [0.5, 0.9, 0.95], meta = {}) {
    const ll = (p) => g.proj.toLonLat(-g.radius + p[0] * g.cell, -g.radius + p[1] * g.cell).map((v) => +v.toFixed(7));
    const features = levels.map((level) => {
      const s = summary(g, level);
      const rings = traceRings(g, s.threshold);
      const outers = rings.filter((r) => signedArea(r) > 0).map((r) => [r]);
      for (const h of rings.filter((r) => signedArea(r) < 0)) {
        // point juste à l'intérieur du trou (à droite de la première arête)
        const [a, b] = h, dx = Math.sign(b[0] - a[0]), dy = Math.sign(b[1] - a[1]);
        const probe = [a[0] + dx * 0.5 + dy * 0.25, a[1] + dy * 0.5 - dx * 0.25];
        const owners = outers.filter((p) => pointInRing(probe, p[0])).sort((p, q) => signedArea(p[0]) - signedArea(q[0]));
        if (owners.length) owners[0].push(h);
      }
      return {
        type: 'Feature',
        properties: { type: 'zone_confiance', niveau: level, surface_km2: +s.areaKm2.toFixed(4) },
        geometry: { type: 'MultiPolygon', coordinates: outers.map((p) => p.map((r) => r.map(ll))) },
      };
    });
    g.sites.forEach((s, i) => features.push({
      type: 'Feature',
      properties: { type: 'site', index: i + 1, techno: s.tech, ta: s.ta ?? null, azimut: s.azimuth ?? null, rsrp: s.rsrp ?? null },
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
    }));
    return { type: 'FeatureCollection', metadata: meta, features };
  }

  /* CSV : lat, lon, tech, mu, ta, azimuth, hpbw, rsrp (séparateur , ou ;) */
  function parseSitesCsv(text) {
    const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error('CSV vide.');
    const sep = lines[0].includes(';') ? ';' : ',';
    const split = (l) => l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1'));
    const head = split(lines[0]).map((h) => h.toLowerCase());
    if (!head.includes('lat') || !head.includes('lon')) throw new Error('Colonnes lat et lon obligatoires.');
    return lines.slice(1).map((line, i) => {
      const cells = split(line);
      const site = {};
      for (const key of ['lat', 'lon', 'mu', 'ta', 'azimuth', 'hpbw', 'rsrp']) {
        const raw = cells[head.indexOf(key)];
        if (!raw) continue;
        const value = Number(sep === ';' ? raw.replace(',', '.') : raw);
        if (!Number.isFinite(value)) throw new Error(`Ligne ${i + 2} : ${key} non numérique.`);
        site[key] = value;
      }
      site.tech = (cells[head.indexOf('tech')] || 'LTE').toUpperCase();
      if (!TA_MAX[site.tech]) throw new Error(`Ligne ${i + 2} : technologie inconnue.`);
      return site;
    });
  }

  return { parseSitesCsv, C, TA_MAX, taStep, taRing, projector, bearing, angleDiff, antennaLoss, computeGrid, hdrThreshold, traceRings, summary, toGeoJSON };
});
