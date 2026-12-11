(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let report = null;

  const hex = async (file) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), (b) => b.toString(16).padStart(2, '0')).join('');
  const points = () => report.enregistrements.filter((r) => Number.isFinite(r.valeurs.latitude) && Number.isFinite(r.valeurs.longitude));
  const text = (v) => (v && typeof v === 'object' ? JSON.stringify(v.protobuf || v.hex) : String(v ?? ''));

  function row(cells, tag) {
    const tr = document.createElement('tr');
    for (const c of cells) { const el = document.createElement(tag); el.textContent = c; tr.append(el); }
    return tr;
  }

  function show(data) {
    report = null;
    $('andKml').disabled = true;
    $('andTable').textContent = '';
    if (!data || !Array.isArray(data.enregistrements) || data.enregistrements.some((r) => !r || !r.valeurs || typeof r.valeurs !== 'object'))
      throw new Error('Ce fichier n’est pas un rapport de sqlite_wal.py.');
    report = data;
    const columns = [...new Set(data.enregistrements.flatMap((r) => Object.keys(r.valeurs)))];
    $('andTable').append(row(['statut', 'table', 'rowid', 'provenance', ...columns], 'th'));
    for (const r of data.enregistrements) {
      const tr = row([r.statut, r.table, r.rowid, r.source, ...columns.map((c) => text(r.valeurs[c]))], 'td');
      tr.className = r.statut === 'supprimé' ? 'del' : r.statut === 'présent' ? '' : 'old';
      $('andTable').append(tr);
    }
    const n = (s) => data.enregistrements.filter((r) => r.statut === s).length;
    $('andInfo').textContent = `${data.base?.nom} · ${n('présent')} présents, ${n('supprimé')} supprimés, ${n('version antérieure')} version(s) antérieure(s) · SHA-256 base ${data.base?.sha256}`;
    $('andKml').disabled = !points().length;
  }

  $('andDemo').addEventListener('click', () => { show(window.DEMO_ANDROID); $('andInfo').textContent = 'DONNÉES FICTIVES · ' + $('andInfo').textContent; });
  $('andReport').addEventListener('change', async (e) => {
    try { show(JSON.parse(await e.target.files[0].text())); } catch (err) { $('andInfo').textContent = 'Erreur : ' + err.message; }
  });

  $('andKml').addEventListener('click', () => {
    const esc = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
    const marks = points().map((r) => `<Placemark><name>${esc(r.table + ' #' + r.rowid + ' (' + r.statut + ')')}</name><description>${esc(r.source)}</description><Point><coordinates>${r.valeurs.longitude},${r.valeurs.latitude}</coordinates></Point></Placemark>`);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${marks.join('')}</Document></kml>`], { type: 'application/vnd.google-earth.kml+xml' }));
    a.download = 'positions.kml';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  $('andDir').addEventListener('change', async (e) => {
    const out = $('andCheck');
    out.textContent = 'Vérification…';
    try {
      // chemin relatif au dossier choisi
      const files = new Map(Array.from(e.target.files, (f) => [f.webkitRelativePath.split('/').slice(1).join('/'), f]));
      const mf = files.get('manifest.json'), seal = files.get('manifest.sha256');
      if (!mf || !seal) throw new Error('manifest.json ou manifest.sha256 absent.');
      const problems = [];
      if ((await hex(mf)) !== (await seal.text()).split(/\s+/)[0]) problems.push('manifest.json modifié');
      const items = JSON.parse(await mf.text()).elements.filter((i) => i.sha256);
      for (const i of items) {
        const f = files.get(i.fichier);
        if (!f) problems.push('manquant : ' + i.fichier);
        else if ((await hex(f)) !== i.sha256) problems.push('modifié : ' + i.fichier);
      }
      out.textContent = problems.length ? problems.join('\n') : `Intégrité vérifiée : ${items.length} fichier(s) conforme(s) au manifeste.`;
    } catch (err) { out.textContent = 'Erreur : ' + err.message; }
  });
})();
