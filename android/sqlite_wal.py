#!/usr/bin/env python3
"""Récupération d'enregistrements SQLite à partir de la base et de son WAL.

La base n'est JAMAIS ouverte avec le moteur SQLite (une ouverture peut déclencher
un checkpoint et détruire le WAL) : les deux fichiers sont lus octet par octet.

Portée : cellules des pages feuilles de tables, dans la base et dans toutes les
trames du WAL. Non couverts : freeblocks, espace libre des pages, index, tables
WITHOUT ROWID, journal « rollback ».
"""
import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path


def varint(buf, pos):
    value = 0
    for i in range(8):
        byte = buf[pos + i]
        value = (value << 7) | (byte & 0x7F)
        if not byte & 0x80:
            return value, pos + i + 1
    return (value << 8) | buf[pos + 8], pos + 9


def record(payload, encoding="utf-8"):
    header_len, pos = varint(payload, 0)
    types = []
    while pos < header_len:
        serial, pos = varint(payload, pos)
        types.append(serial)
    body, values = header_len, []
    for t in types:
        if t == 0:
            size, value = 0, None
        elif t <= 6:
            size = (1, 2, 3, 4, 6, 8)[t - 1]
            value = int.from_bytes(payload[body:body + size], "big", signed=True)
        elif t == 7:
            size, value = 8, struct.unpack(">d", payload[body:body + 8])[0]
        elif t in (8, 9):
            size, value = 0, t - 8
        elif t >= 12:
            size = (t - 12) // 2
            raw = bytes(payload[body:body + size])
            value = raw if t % 2 == 0 else raw.decode(encoding, "replace")
        else:
            raise ValueError("type série réservé")
        if body + size > len(payload):
            raise ValueError("enregistrement tronqué")
        body += size
        values.append(value)
    return values


def leaf_cells(page, number, usable, encoding):
    """Rend (rowid, valeurs) pour une page feuille de table."""
    base = 100 if number == 1 else 0
    if len(page) < base + 8 or page[base] != 0x0D:
        return
    count = int.from_bytes(page[base + 3:base + 5], "big")
    for i in range(count):
        try:
            pointer = int.from_bytes(page[base + 8 + 2 * i:base + 10 + 2 * i], "big")
            length, pos = varint(page, pointer)
            rowid, pos = varint(page, pos)
            if length > usable - 35 or pos + length > len(page):
                continue  # pages de débordement non suivies
            yield rowid, record(page[pos:pos + length], encoding)
        except (IndexError, ValueError, struct.error):
            continue


def checksum(data, s0, s1, order):
    words = struct.unpack(f"{order}{len(data) // 4}I", data)
    for i in range(0, len(words), 2):
        s0 = (s0 + words[i] + s1) & 0xFFFFFFFF
        s1 = (s1 + words[i + 1] + s0) & 0xFFFFFFFF
    return s0, s1


def wal_frames(wal, page_size):
    """Trames du WAL : (index, page, image, état)."""
    if len(wal) < 32:
        return []
    magic, _, size, _, salt1, salt2, c1, c2 = struct.unpack(">8I", wal[:32])
    if magic not in (0x377F0682, 0x377F0683) or size != page_size:
        raise ValueError("En-tête WAL invalide ou taille de page différente de la base.")
    order = ">" if magic & 1 else "<"
    s0, s1 = checksum(wal[:24], 0, 0, order)
    chain = (s0, s1) == (c1, c2)
    frames, pending, offset, index = [], [], 32, 0
    while offset + 24 + page_size <= len(wal):
        index += 1
        head = wal[offset:offset + 24]
        page = wal[offset + 24:offset + 24 + page_size]
        number, commit, f1, f2, k1, k2 = struct.unpack(">6I", head)
        if chain and (f1, f2) == (salt1, salt2):
            s0, s1 = checksum(head[:8], s0, s1, order)
            s0, s1 = checksum(page, s0, s1, order)
            chain = (s0, s1) == (k1, k2)
        else:
            chain = False
        frame = {"index": index, "page": number, "image": page, "state": "non valide"}
        frames.append(frame)
        if chain:
            frame["state"] = "non validée"
            pending.append(frame)
            if commit:
                for f in pending:
                    f["state"] = "validée"
                pending = []
        offset += 24 + page_size
    return frames


def table_pages(pages, usable, encoding):
    """Associe chaque page feuille à sa table, d'après l'état courant."""
    def walk(number, seen):
        page = pages.get(number)
        if page is None or number in seen:
            return
        seen.add(number)
        base = 100 if number == 1 else 0
        if page[base] == 0x0D:
            yield number
        elif page[base] == 0x05:
            count = int.from_bytes(page[base + 3:base + 5], "big")
            for i in range(count):
                pointer = int.from_bytes(page[base + 12 + 2 * i:base + 14 + 2 * i], "big")
                yield from walk(int.from_bytes(page[pointer:pointer + 4], "big"), seen)
            yield from walk(int.from_bytes(page[base + 8:base + 12], "big"), seen)

    mapping, schema = {}, {}
    for leaf in walk(1, set()):
        for _, row in leaf_cells(pages[leaf], leaf, usable, encoding):
            if len(row) >= 5 and row[0] == "table" and row[3]:
                schema[row[1]] = (row[3], row[4] or "")
    for name, (root, _) in schema.items():
        for leaf in walk(root, set()):
            mapping[leaf] = name
    return mapping, schema


def column_names(sql):
    """Noms de colonnes tirés du CREATE TABLE (découpage aux virgules de premier niveau)."""
    inner = sql[sql.find("(") + 1:sql.rfind(")")]
    parts, depth, current = [], 0, ""
    for ch in inner:
        depth += {"(": 1, ")": -1}.get(ch, 0)
        if ch == "," and depth == 0:
            parts.append(current)
            current = ""
        else:
            current += ch
    parts.append(current)
    names, rowid_alias = [], None
    for part in parts:
        words = part.split()
        if not words or words[0].upper() in ("PRIMARY", "UNIQUE", "CHECK", "FOREIGN", "CONSTRAINT"):
            continue
        if "INTEGER PRIMARY KEY" in " ".join(words[1:]).upper():
            rowid_alias = len(names)
        names.append(words[0].strip('"`[]'))
    return names, rowid_alias


def protobuf(data, depth=0):
    """Décodage Protobuf sans schéma ; None si les octets n'en sont pas."""
    pos, fields = 0, []

    def read():
        nonlocal pos
        value = shift = 0
        while shift < 70:
            byte = data[pos]
            pos += 1
            value |= (byte & 0x7F) << shift
            if not byte & 0x80:
                return value
            shift += 7
        raise ValueError

    try:
        while pos < len(data):
            key = read()
            number, wire = key >> 3, key & 7
            if not number:
                return None
            if wire == 0:
                fields.append({"champ": number, "valeur": read()})
            elif wire in (1, 2, 5):
                size = read() if wire == 2 else (8 if wire == 1 else 4)
                if pos + size > len(data):
                    return None
                raw = data[pos:pos + size]
                pos += size
                if wire != 2:
                    fields.append({"champ": number, "valeur": raw.hex()})
                    continue
                try:
                    text = raw.decode("utf-8")
                except UnicodeDecodeError:
                    text = None
                if text is not None and text.isprintable():
                    fields.append({"champ": number, "valeur": text})
                else:
                    sub = protobuf(raw, depth + 1) if raw and depth < 20 else None
                    fields.append({"champ": number, "valeur": sub if sub is not None else raw.hex()})
            else:
                return None
    except (IndexError, ValueError):
        return None
    return fields or None


def analyse(db_path, wal_path=None):
    db_path = Path(db_path)
    wal_path = Path(wal_path) if wal_path else Path(str(db_path) + "-wal")
    if not wal_path.exists() and str(wal_path) != f"{db_path}-wal":
        raise ValueError(f"WAL introuvable : {wal_path}")
    db = db_path.read_bytes()
    wal = wal_path.read_bytes() if wal_path.exists() else b""
    if db[:16] != b"SQLite format 3\x00":
        raise ValueError("Ce n'est pas une base SQLite 3 (base chiffrée ?).")
    page_size = int.from_bytes(db[16:18], "big")
    page_size = 65536 if page_size == 1 else page_size
    usable = page_size - db[20]
    encoding = {2: "utf-16-le", 3: "utf-16-be"}.get(int.from_bytes(db[56:60], "big"), "utf-8")

    main = {i + 1: db[i * page_size:(i + 1) * page_size] for i in range(len(db) // page_size)}
    frames = wal_frames(wal, page_size)
    current = dict(main)
    for f in frames:
        if f["state"] == "validée":
            current[f["page"]] = f["image"]

    mapping, schema = table_pages(current, usable, encoding)
    # les pages libérées gardent leur dernière table connue
    older, _ = table_pages(main, usable, encoding)
    mapping = {**older, **mapping}

    def rows(number, page):
        table = mapping.get(number)
        if table is None and number == 1:
            return
        for rowid, values in leaf_cells(page, number, usable, encoding):
            yield table or "(inconnue)", rowid, values

    live = {}
    for number, table in mapping.items():
        if number in current and table in schema:
            for _, rowid, values in rows(number, current[number]):
                live[(table, rowid)] = values

    history = [(n, p, "base") for n, p in main.items()]
    history += [(f["page"], f["image"], f"WAL trame {f['index']} ({f['state']})") for f in frames]
    results, seen = [], set()
    columns = {name: column_names(sql) for name, (_, sql) in schema.items()}

    def emit(table, rowid, values, status, source):
        names, alias = columns.get(table, ([], None))
        item = {}
        for i, value in enumerate(values):
            name = names[i] if i < len(names) else f"col{i}"
            if i == alias and value is None:
                value = rowid
            if isinstance(value, bytes):
                decoded = protobuf(value)
                value = {"hex": value.hex(), **({"protobuf": decoded} if decoded else {})}
            item[name] = value
        results.append({"table": table, "rowid": rowid, "statut": status, "source": source, "valeurs": item})

    sources = {}
    for number, page, source in history:
        for table, rowid, values in rows(number, page):
            sources.setdefault((table, rowid, repr(values)), (values, source))
    for (table, rowid, key), (values, source) in sources.items():
        if (table, rowid) in live and repr(live[(table, rowid)]) == key:
            status = "présent"
        else:
            status = "version antérieure" if (table, rowid) in live else "supprimé"
        emit(table, rowid, values, status, source)

    results.sort(key=lambda r: (r["table"], r["rowid"], r["statut"]))
    return {
        "base": {"nom": db_path.name, "sha256": hashlib.sha256(db).hexdigest()},
        "wal": {"nom": wal_path.name, "sha256": hashlib.sha256(wal).hexdigest(), "trames": len(frames)} if wal else None,
        "enregistrements": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("base")
    parser.add_argument("--wal", help="chemin du WAL (défaut : <base>-wal)")
    parser.add_argument("--json", help="fichier de sortie (défaut : écran)")
    args = parser.parse_args()
    try:
        report = analyse(args.base, args.wal)
    except (OSError, ValueError) as error:
        sys.exit(f"Erreur : {error}")
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.json:
        Path(args.json).write_text(text, encoding="utf-8")
        print(f"{len(report['enregistrements'])} enregistrements -> {args.json}")
    else:
        print(text)


if __name__ == "__main__":
    main()
