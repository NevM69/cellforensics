(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let grid = null;

  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#tabs button').forEach((o) => o.classList.toggle('on', o === b));
    document.querySelectorAll('main > section').forEach((s) => { s.hidden = s.id !== b.dataset.tab; });
  }));

  const FIELDS = [['lat', 'Latitude'], ['lon', 'Longitude'], ['tech', 'Techno'], ['mu', 'µ (5G)'], ['ta', 'TA'], ['azimuth', 'Azimut °'], ['hpbw', 'Ouverture °'], ['rsrp', 'RSRP dBm']];

  function addSite(v = {}) {
    const box = document.createElement('div');
    box.className = 'site';
    for (const [key, label] of FIELDS) {
      const l = document.createElement('label');
      l.textContent = label;
      const el = document.createElement(key === 'tech' ? 'select' : 'input');
      if (key === 'tech') ['GSM', 'LTE', 'NR'].forEach((t) => el.add(new Option(t)));
      else { el.type = 'number'; el.step = 'any'; }
      el.dataset.key = key;
      el.value = v[key] ?? ({ tech: 'LTE', hpbw: 65, mu: 0 }[key] ?? '');
      l.append(el);
      box.append(l);
    }
    const del = document.createElement('button');
    del.textContent = 'Retirer';
    del.addEventListener('click', () => { box.remove(); invalidate(); });
    box.append(del);
    $('sites').append(box);
  }

  function readSites() {
    return Array.from(document.querySelectorAll('.site'), (box, i) => {
      const s = {};
      box.querySelectorAll('[data-key]').forEach((el) => {
        const k = el.dataset.key;
        if (el.validity.badInput) throw new Error(`Site ${i + 1} : valeur non numérique.`);
        s[k] = k === 'tech' ? el.value : el.value === '' ? null : Number(el.value);
      });
      if (s.lat == null || s.lon == null) throw new Error(`Site ${i + 1} : latitude et longitude obligatoires.`);
      if (s.tech !== 'NR') s.mu = 0;
      return s;
    });
  }

  const options = () => ({ pathLossN: +$('n').value || 3.5, sigmaRsrp: +$('srsrp').value || 8, sigmaAz: +$('saz').value || 12, nlosFactor: +$('nlos').value || 3 });

  // toute modification des entrées périme le résultat affiché et l'export
  function invalidate() {
    grid = null;
    $('export').disabled = true;
    $('stats').textContent = '';
    $('map').getContext('2d').clearRect(0, 0, $('map').width, $('map').height);
  }

  function draw(g) {
    const cv = $('map'), ctx = cv.getContext('2d'), W = cv.width, n = g.n;
    const heat = document.createElement('canvas');
    heat.width = heat.height = n;
    const hctx = heat.getContext('2d'), img = hctx.createImageData(n, n);
    let max = 0;
    for (const p of g.prob) if (p > max) max = p;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const v = Math.sqrt(g.prob[j * n + i] / max);
      img.data.set([47 + 200 * v, 129 + 60 * v, 247 - 150 * v, 190 * v], ((n - 1 - j) * n + i) * 4);
    }
    hctx.putImageData(img, 0, 0);
    ctx.clearRect(0, 0, W, W);
    ctx.drawImage(heat, 0, 0, W, W);
    const k = W / n, X = (i) => i * k, Y = (j) => W - j * k;
    for (const [level, color] of [[0.95, '#ffe66d'], [0.9, '#ffb02e'], [0.5, '#ff5d5d']]) {
      ctx.beginPath();
      for (const ring of Geo.traceRings(g, Geo.hdrThreshold(g.prob, level)))
        ring.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))));
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
    }
    const sx = (x) => ((x + g.radius) / (2 * g.radius)) * W, sy = (y) => W - sx(y);
    ctx.font = '20px system-ui';
    g.sites.forEach((s, i) => {
      const x = sx(s.x), y = sy(s.y);
      if (s.azimuth != null) {
        const a = (s.azimuth * Math.PI) / 180;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 40 * Math.sin(a), y - 40 * Math.cos(a));
        ctx.strokeStyle = '#2f81f7'; ctx.lineWidth = 4; ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.fillStyle = '#2f81f7'; ctx.fill();
      ctx.fillStyle = '#e6edf3'; ctx.fillText('S' + (i + 1), x + 11, y - 8);
    });
    const peak = Geo.summary(g, 0.5).peak, [px, py] = g.proj.toXY(peak.lat, peak.lon);
    ctx.beginPath(); ctx.arc(sx(px), sy(py), 6, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    // barre d'échelle et nord
    const nice = [1, 2, 5].flatMap((m) => [10, 100, 1000, 10000, 100000].map((p) => m * p)).sort((a, b) => a - b);
    const len = nice.filter((m) => m <= g.radius * 0.6).pop() || 10;
    ctx.fillStyle = '#e6edf3'; ctx.fillRect(24, W - 30, (len / (2 * g.radius)) * W, 4);
    ctx.fillText(len >= 1000 ? len / 1000 + ' km' : len + ' m', 24, W - 40);
    ctx.fillText('N ↑', W - 56, 34);
  }

  function run() {
    $('geoErr').textContent = '';
    invalidate();
    try {
      const sites = readSites();
      grid = Geo.computeGrid(sites, options());
      draw(grid);
      const s50 = Geo.summary(grid, 0.5), s90 = Geo.summary(grid, 0.9), s95 = Geo.summary(grid, 0.95);
      const fmt = (v) => (v < 0.1 ? v.toFixed(3) : v.toFixed(2)) + ' km²';
      $('stats').textContent = `Pic : ${s50.peak.lat.toFixed(5)}, ${s50.peak.lon.toFixed(5)} · 50 % : ${fmt(s50.areaKm2)} · 90 % : ${fmt(s90.areaKm2)} · 95 % : ${fmt(s95.areaKm2)} · maille ${grid.cell.toFixed(1)} m`;
      const outside = grid.sites.flatMap((p, i) => (Math.max(Math.abs(p.x), Math.abs(p.y)) > grid.radius ? ['S' + (i + 1)] : []));
      if (outside.length) $('stats').textContent += ` · hors carte : ${outside.join(', ')} (pris en compte)`;
      $('export').disabled = false;
    } catch (e) { $('geoErr').textContent = e.message; }
  }

  $('add').addEventListener('click', () => { addSite(); invalidate(); });
  $('run').addEventListener('click', run);
  $('geo').addEventListener('input', (e) => { if (e.target.id !== 'csv') invalidate(); });
  $('demo').addEventListener('click', () => {
    $('sites').textContent = '';
    addSite({ lat: 46.2, lon: 6.14, ta: 9, azimuth: 60, rsrp: -92 });
    addSite({ lat: 46.2075, lon: 6.1515, azimuth: 220, rsrp: -97 });
    addSite({ lat: 46.1975, lon: 6.1545, azimuth: 300, rsrp: -101 });
    run();
  });
  // même format que python/vraisemblance.py
  $('csv').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    $('geoErr').textContent = '';
    try {
      const rows = Geo.parseSitesCsv(await file.text());
      $('sites').textContent = '';
      rows.forEach(addSite);
      run();
    } catch (err) { invalidate(); $('geoErr').textContent = err.message; }
    e.target.value = '';
  });
  $('export').addEventListener('click', () => {
    const gj = Geo.toGeoJSON(grid, [0.5, 0.9, 0.95], { outil: 'CellForensics', genere_utc: new Date().toISOString(), hypotheses: options(), sites: grid.sites.map(({ x, y, ring, ...s }) => s) });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(gj)], { type: 'application/geo+json' }));
    a.download = 'zones.geojson';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  const decode = (outId, fn) => {
    try { $(outId).textContent = JSON.stringify(fn(), null, 2); } catch (e) { $(outId).textContent = 'Erreur : ' + e.message; }
  };
  $('smsGo').addEventListener('click', () => decode('smsOut', () => Decoders.decodeSms($('smsIn').value, { hasSmsc: $('smsc').checked })));
  $('idGo').addEventListener('click', () => decode('idOut', () => {
    const t = $('idType').value, v = $('idIn').value;
    if (t === 'IMEI') return Decoders.decodeImei(v);
    if (t === 'IMSI') return Decoders.decodeImsi(v, +$('mnc').value);
    return Decoders.splitCellId(v, t, +$('gnb').value);
  }));
  $('pbGo').addEventListener('click', () => decode('pbOut', () => Decoders.decodeProtobuf(Decoders.hexToBytes($('pbIn').value))));
  $('file').addEventListener('change', async () => {
    const out = $('hashOut');
    out.textContent = '';
    for (const f of $('file').files) {
      try {
        const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer());
        const hex = Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
        out.textContent += `${hex}  ${f.name}  (${f.size} octets, ${new Date().toISOString()})\n`;
      } catch (e) { out.textContent += `Erreur sur ${f.name} : ${e.message}\n`; }
    }
  });

  addSite();
})();
