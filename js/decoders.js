/* Décodeurs : SMS PDU (3GPP TS 23.040/23.038), IMEI, IMSI, ECGI/NCI, Protobuf sans schéma. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Decoders = factory();
})(this, function () {
  'use strict';

  function hexToBytes(hex) {
    const h = String(hex).replace(/\s+|0x|:/g, '');
    if (!h || h.length % 2 || /[^0-9a-f]/i.test(h)) throw new Error('Hexadécimal invalide (nombre pair de caractères 0-9 A-F).');
    return Uint8Array.from(h.match(/../g), (b) => parseInt(b, 16));
  }

  const GSM7 = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ\u001bÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
  const GSM7_EXT = { 10: '\f', 20: '^', 40: '{', 41: '}', 47: '\\', 60: '[', 61: '~', 62: ']', 64: '|', 101: '€' };

  function unpack7(bytes, count, fillBits = 0) {
    const out = [];
    for (let k = 0; k < count; k++) {
      const bit = fillBits + 7 * k, i = bit >> 3;
      if (bit + 7 > bytes.length * 8) throw new Error('Données utilisateur tronquées.');
      out.push(((bytes[i] | ((bytes[i + 1] || 0) << 8)) >> (bit & 7)) & 0x7f);
    }
    return out;
  }

  function gsm7Text(septets) {
    let s = '';
    for (let i = 0; i < septets.length; i++) {
      if (septets[i] === 0x1b && i + 1 < septets.length) { const c = septets[++i]; s += GSM7_EXT[c] ?? GSM7[c]; }
      else s += GSM7[septets[i]];
    }
    return s;
  }

  const swapped = (bytes) => Array.from(bytes, (b) => '0123456789*#abc'.charAt(b & 15) + ((b >> 4) === 15 ? '' : '0123456789*#abc'.charAt(b >> 4))).join('');

  function address(bytes, toa, digits) {
    if (((toa >> 4) & 7) === 5) return gsm7Text(unpack7(bytes, Math.floor((digits * 4) / 7)));
    return (((toa >> 4) & 7) === 1 ? '+' : '') + swapped(bytes).slice(0, digits);
  }

  function timestamp(b) {
    const v = (x) => (x & 15) * 10 + (x >> 4);
    const tzRaw = b[6];
    const quarters = (tzRaw & 7) * 10 + (tzRaw >> 4);
    const sign = tzRaw & 8 ? -1 : 1;
    const p = (x) => String(x).padStart(2, '0');
    const [yy, mo, dd, hh, mi, ss] = Array.from(b.slice(0, 6), v);
    if (mo < 1 || mo > 12 || dd < 1 || dd > 31 || hh > 23 || mi > 59 || ss > 59) throw new Error('Horodatage SCTS invalide.');
    const offset = sign * quarters * 15;
    const year = yy < 90 ? 2000 + yy : 1900 + yy;
    const local = `${year}-${p(mo)}-${p(dd)}T${p(hh)}:${p(mi)}:${p(ss)}${sign < 0 ? '-' : '+'}${p(Math.floor(Math.abs(offset) / 60))}:${p(Math.abs(offset) % 60)}`;
    const utc = new Date(Date.UTC(year, mo - 1, dd, hh, mi, ss) - offset * 60000).toISOString().replace('.000', '');
    return { local, utc };
  }

  function alphabet(dcs) {
    if ((dcs & 0xc0) === 0) { if (dcs & 0x20) return 'compressé'; return ['GSM 7 bits', '8 bits', 'UCS-2', 'GSM 7 bits'][(dcs >> 2) & 3]; }
    if ((dcs & 0xf0) === 0xf0) return dcs & 4 ? '8 bits' : 'GSM 7 bits';
    if ((dcs & 0xf0) === 0xe0) return 'UCS-2';
    return 'GSM 7 bits';
  }

  function decodeSms(hex, { hasSmsc = true } = {}) {
    const b = hexToBytes(hex);
    let p = 0;
    const take = (n) => { if (p + n > b.length) throw new Error('PDU tronquée.'); const s = b.slice(p, p + n); p += n; return s; };
    const byte = () => take(1)[0];
    const out = {};
    if (hasSmsc) {
      const len = byte();
      if (len) { const toa = byte(); const raw = take(len - 1); out.smsc = (((toa >> 4) & 7) === 1 ? '+' : '') + swapped(raw); }
      else out.smsc = '(par défaut de la SIM)';
    }
    const first = byte();
    const mti = first & 3;
    if (mti > 1) throw new Error('Type de PDU non pris en charge (SMS-DELIVER et SMS-SUBMIT uniquement).');
    out.type = mti === 0 ? 'SMS-DELIVER (reçu)' : 'SMS-SUBMIT (émis)';
    if (mti === 1) out.messageReference = byte();
    const digits = byte(), toa = byte();
    out[mti === 0 ? 'expediteur' : 'destinataire'] = address(take(Math.ceil(digits / 2)), toa, digits);
    out.pid = byte();
    const dcs = byte();
    out.dcs = dcs;
    out.alphabet = alphabet(dcs);
    out.silencieux = out.pid === 0x40; // "Short Message Type 0"
    if (mti === 0) { const t = timestamp(take(7)); out.horodatageSmsc = t.local; out.horodatageUtc = t.utc; }
    else { const vpf = (first >> 3) & 3; if (vpf === 2) take(1); else if (vpf) take(7); }

    const udl = byte();
    const seven = out.alphabet === 'GSM 7 bits';
    const ud = take(seven ? Math.ceil((udl * 7) / 8) : udl);
    let headerLen = 0;
    if (first & 0x40) {
      headerLen = ud[0] + 1;
      if (headerLen > ud.length) throw new Error('En-tête UDH tronqué.');
      for (let i = 1; i + 1 < headerLen; i += 2 + ud[i + 1]) {
        const iei = ud[i], d = ud.slice(i + 2, i + 2 + ud[i + 1]);
        if (iei === 0 && d.length === 3) out.concatenation = { reference: d[0], total: d[1], partie: d[2] };
        if (iei === 8 && d.length === 4) out.concatenation = { reference: d[0] * 256 + d[1], total: d[2], partie: d[3] };
      }
    }
    if (out.alphabet === 'compressé') out.texte = '(contenu compressé, non décodé)';
    else if (seven) {
      const headSeptets = Math.ceil((headerLen * 8) / 7);
      out.texte = gsm7Text(unpack7(ud, udl).slice(headSeptets));
    } else {
      const body = ud.slice(headerLen);
      if (out.alphabet === 'UCS-2') {
        let s = '';
        for (let i = 0; i + 1 < body.length; i += 2) s += String.fromCharCode((body[i] << 8) | body[i + 1]);
        out.texte = s;
      } else out.texte = '[binaire] ' + Array.from(body, (x) => x.toString(16).padStart(2, '0')).join(' ');
    }
    return out;
  }

  function luhnCheckDigit(d14) {
    let sum = 0;
    for (let i = 0; i < d14.length; i++) { let v = +d14[i]; if (i % 2) { v *= 2; if (v > 9) v -= 9; } sum += v; }
    return (10 - (sum % 10)) % 10;
  }

  function decodeImei(s) {
    const d = String(s).replace(/[\s\-/]/g, '');
    if (!/^\d{14,16}$/.test(d)) throw new Error('IMEI : 14, 15 ou 16 (IMEISV) chiffres attendus.');
    const out = { tac: d.slice(0, 8), numeroSerie: d.slice(8, 14) };
    if (d.length === 16) out.versionLogicielle = d.slice(14);
    else {
      const expected = luhnCheckDigit(d.slice(0, 14));
      out.cleLuhnCalculee = expected;
      if (d.length === 15) out.cleValide = expected === +d[14];
    }
    return out;
  }

  function decodeImsi(s, mncLength = 2) {
    const d = String(s).replace(/\s/g, '');
    if (!/^\d{6,15}$/.test(d)) throw new Error('IMSI : 6 à 15 chiffres attendus.');
    return {
      mcc: d.slice(0, 3), mnc: d.slice(3, 3 + mncLength), msin: d.slice(3 + mncLength),
      note: 'La longueur du MNC (2 ou 3) dépend du pays et ne se déduit pas de l’IMSI seul.',
    };
  }

  function splitCellId(value, kind, gnbBits = 24) {
    const text = String(value).trim();
    if (!/^(\d+|0x[0-9a-f]+)$/i.test(text)) throw new Error('Identifiant : entier décimal ou hexadécimal (0x…) attendu.');
    const v = BigInt(text);
    const total = kind === 'ECGI' ? 28 : 36;
    const cellBits = kind === 'ECGI' ? 8 : 36 - gnbBits;
    if (kind !== 'ECGI' && !(gnbBits >= 22 && gnbBits <= 32)) throw new Error('Longueur du gNB ID : 22 à 32 bits.');
    if (v >= 1n << BigInt(total)) throw new Error(`Valeur trop grande pour ${total} bits.`);
    const node = Number(v >> BigInt(cellBits)), cell = Number(v & ((1n << BigInt(cellBits)) - 1n));
    return kind === 'ECGI' ? { enodebId: node, cellId: cell } : { gnbId: node, cellId: cell, bitsGnb: gnbBits };
  }

  function decodeProtobuf(bytes, depth = 0) {
    let p = 0;
    const varint = () => {
      let r = 0n, shift = 0n;
      for (let i = 0; i < 10; i++) {
        if (p >= bytes.length) throw new Error('Protobuf tronqué.');
        const x = bytes[p++];
        r |= BigInt(x & 0x7f) << shift;
        if (!(x & 0x80)) return r;
        shift += 7n;
      }
      throw new Error('Varint trop long.');
    };
    const take = (n) => { if (n > bytes.length - p) throw new Error('Protobuf tronqué.'); const s = bytes.slice(p, p + n); p += n; return s; };
    const fields = [];
    while (p < bytes.length) {
      const key = varint();
      const field = Number(key >> 3n), wire = Number(key & 7n);
      if (!field) throw new Error('Numéro de champ 0 : ce ne sont pas des données Protobuf.');
      if (wire === 0) fields.push({ champ: field, type: 'varint', valeur: varint().toString() });
      else if (wire === 1 || wire === 5) {
        const raw = take(wire === 1 ? 8 : 4), dv = new DataView(raw.buffer);
        fields.push(wire === 1
          ? { champ: field, type: 'fixed64', valeur: dv.getBigUint64(0, true).toString(), double: dv.getFloat64(0, true) }
          : { champ: field, type: 'fixed32', valeur: dv.getUint32(0, true), float: dv.getFloat32(0, true) });
      } else if (wire === 2) {
        const len = varint();
        const raw = take(Number(len > BigInt(bytes.length) ? BigInt(bytes.length) + 1n : len));
        let text = null;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch (_) { /* binaire */ }
        if (text !== null && !/[\x00-\x08\x0e-\x1f]/.test(text)) { fields.push({ champ: field, type: 'texte', valeur: text }); continue; }
        let sub = null;
        if (depth < 20 && raw.length) try { sub = decodeProtobuf(raw, depth + 1); } catch (_) { /* pas un message */ }
        fields.push(sub ? { champ: field, type: 'message', valeur: sub }
          : { champ: field, type: 'octets', valeur: Array.from(raw, (x) => x.toString(16).padStart(2, '0')).join('') });
      } else throw new Error('Type de fil non pris en charge : ' + wire);
    }
    return fields;
  }

  return { hexToBytes, decodeSms, decodeImei, decodeImsi, splitCellId, decodeProtobuf, luhnCheckDigit };
});
