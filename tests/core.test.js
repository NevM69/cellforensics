const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../js/geo.js');
const D = require('../js/decoders.js');

test('pas de Timing Advance', () => {
  assert.ok(Math.abs(G.taStep('GSM') - 553.46) < 0.01);
  assert.ok(Math.abs(G.taStep('LTE') - 78.07) < 0.01);
  assert.ok(Math.abs(G.taStep('NR', 1) - 39.04) < 0.01);
  assert.throws(() => G.taRing('GSM', 64));
});

test('la zone à 90 % tombe dans l’anneau et le secteur', () => {
  const g = G.computeGrid([{ lat: 48.85, lon: 2.35, tech: 'LTE', ta: 10, azimuth: 90, hpbw: 65 }]);
  const s = G.summary(g, 0.9);
  const [x, y] = g.proj.toXY(s.peak.lat, s.peak.lon);
  assert.ok(Math.abs(G.angleDiff(G.bearing(x, y), 90)) <= 33);
  assert.ok(Math.hypot(x, y) > 600 && Math.hypot(x, y) < 900);
  assert.ok(s.areaKm2 > 0.03 && s.areaKm2 < 0.5, String(s.areaKm2));
});

test('le RSRP différentiel retrouve une position simulée', () => {
  const o = { lat: 46.2, lon: 6.14 };
  const p = G.projector(o.lat, o.lon);
  const target = [400, 300];
  const sites = [[0, 0], [1500, 0], [0, 1500], [1200, 1300]].map(([x, y]) => {
    const [lon, lat] = p.toLonLat(x, y);
    return { lat, lon, tech: 'LTE', rsrp: -35 * Math.log10(Math.hypot(target[0] - x, target[1] - y)) - 5 };
  });
  const g = G.computeGrid(sites, { radius: 2500, sigmaRsrp: 3 });
  const s = G.summary(g, 0.9);
  const [x, y] = g.proj.toXY(s.peak.lat, s.peak.lon);
  assert.ok(Math.hypot(x - target[0], y - target[1]) < 60);
});

test('GeoJSON : anneaux fermés, trou conservé, orientation RFC 7946', () => {
  const g = G.computeGrid([{ lat: 48.85, lon: 2.35, tech: 'LTE', ta: 12 }]);
  const gj = G.toGeoJSON(g, [0.9]);
  const polys = gj.features[0].geometry.coordinates;
  assert.equal(polys.length, 1);
  assert.equal(polys[0].length, 2, 'un anneau complet a un trou central');
  const area = (r) => r.reduce((s, q, i) => (i ? s + r[i - 1][0] * q[1] - q[0] * r[i - 1][1] : 0), 0);
  assert.ok(area(polys[0][0]) > 0 && area(polys[0][1]) < 0);
  for (const r of polys[0]) assert.deepEqual(r[0], r.at(-1));
});

test('entrées invalides refusées', () => {
  assert.throws(() => G.computeGrid([]));
  assert.throws(() => G.computeGrid([{ lat: 48, lon: 2, tech: 'LTE', rsrp: -90 }]));
  assert.throws(() => G.computeGrid([{ lat: 99, lon: 2, tech: 'LTE', ta: 1 }]));
});

test('SMS-DELIVER GSM 7 bits', () => {
  const m = D.decodeSms('07917283010010F5040BC87238880900F10000993092516195800AE8329BFD4697D9EC37');
  assert.equal(m.smsc, '+27381000015');
  assert.equal(m.texte, 'hellohello');
  assert.equal(m.horodatageSmsc, '1999-03-29T15:16:59+02:00');
  assert.equal(m.horodatageUtc, '1999-03-29T13:16:59Z');
});

test('SMS-SUBMIT, UCS-2, UDH et SMS silencieux', () => {
  assert.equal(D.decodeSms('0011000B916407281553F80000AA0AE8329BFD4697D9EC37').texte, 'hellohello');
  const m = D.decodeSms('00440B913366666666F640086221010121004008050003A5020100E9', {});
  assert.deepEqual(m.concatenation, { reference: 165, total: 2, partie: 1 });
  assert.equal(m.texte, 'é');
  assert.equal(m.silencieux, true);
  // UDH + GSM 7 bits : 6 octets d'en-tête, 1 bit de bourrage
  assert.equal(D.decodeSms('00400B913366666666F6000062210101210040' + '09' + '050003420201' + 'C262').texte, 'ab');
  assert.throws(() => D.decodeSms('00040B91'));
});

test('IMEI, IMSI, identifiants de cellule', () => {
  assert.equal(D.decodeImei('490154203237518').cleValide, true);
  assert.equal(D.decodeImei('490154203237519').cleValide, false);
  assert.equal(D.decodeImsi('208150123456789').mcc, '208');
  assert.deepEqual(D.splitCellId('0x1234501', 'ECGI'), { enodebId: 0x12345, cellId: 1 });
  assert.equal(D.splitCellId((1000n * 4096n + 7n).toString(), 'NCI', 24).gnbId, 1000);
  assert.throws(() => D.splitCellId('268435456', 'ECGI'));
});

test('Protobuf sans schéma', () => {
  const f = D.decodeProtobuf(D.hexToBytes('089601120774657374696e671a03089601'));
  assert.equal(f[0].valeur, '150');
  assert.equal(f[1].valeur, 'testing');
  assert.equal(f[2].valeur[0].valeur, '150');
  assert.throws(() => D.decodeProtobuf(D.hexToBytes('12ff01')));
});

test('contours : aire signée égale au nombre de cellules (grilles aléatoires)', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0; t < 200; t++) {
    const n = 12;
    const prob = Float64Array.from({ length: n * n }, () => (rnd() < 0.5 ? 1 : 0));
    const rings = G.traceRings({ n, prob }, 1);
    const area = rings.reduce((a, r) => a + r.reduce((s, q, i) => (i ? s + r[i - 1][0] * q[1] - q[0] * r[i - 1][1] : 0), 0) / 2, 0);
    assert.equal(area, prob.reduce((a, b) => a + b, 0));
  }
});

test('import CSV', () => {
  const rows = G.parseSitesCsv(require('node:fs').readFileSync(__dirname + '/../docs/exemple_sites.csv', 'utf8'));
  assert.equal(rows.length, 3);
  assert.equal(rows[0].ta, 9);
  assert.equal(rows[1].ta, undefined);
  assert.equal(G.parseSitesCsv('lat;lon\n46,2;6,14')[0].lat, 46.2);
  assert.throws(() => G.parseSitesCsv('a,b\n1,2'));
});
