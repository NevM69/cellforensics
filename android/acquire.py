#!/usr/bin/env python3
"""Acquisition logique Android par ADB, avec empreintes SHA-256 et journal.

Prérequis : débogage USB activé et ordinateur autorisé sur l'appareil. Le script
ne contourne aucun verrouillage et n'écrit rien volontairement sur l'appareil
(l'usage d'ADB laisse néanmoins des traces : documentez-le).
"""
import argparse
import hashlib
import json
import shlex
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

COMMANDS = {
    "getprop.txt": "getprop",
    "date_appareil.txt": "date +%Y-%m-%dT%H:%M:%S%z",
    "packages.txt": "pm list packages -f -i -U",
    "packages_desinstalles.txt": "pm list packages -u",
    "dumpsys_package.txt": "dumpsys package",
    "dumpsys_usagestats.txt": "dumpsys usagestats",
    "dumpsys_battery.txt": "dumpsys battery",
    "dumpsys_location.txt": "dumpsys location",
}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def run(command, timeout=600):
    return subprocess.run(command, capture_output=True, timeout=timeout)


def acquire(out, adb=("adb",), serial=None, root=False, pulls=(), operator="", case=""):
    out = Path(out)
    if out.exists() and any(out.iterdir()):
        raise ValueError("Le dossier de sortie n'est pas vide.")
    out.mkdir(parents=True, exist_ok=True)

    listing = run([*adb, "devices"]).stdout.decode(errors="replace")
    devices = [line.split("\t") for line in listing.splitlines()[1:] if "\t" in line]
    ready = [d[0] for d in devices if d[1].strip() == "device"]
    if serial is None:
        if len(ready) != 1:
            raise ValueError(f"Un seul appareil autorisé attendu, {len(ready)} trouvé(s). Utilisez --serial.")
        serial = ready[0]
    elif serial not in ready:
        raise ValueError(f"Appareil {serial} absent ou non autorisé.")

    manifest = {"dossier": case, "operateur": operator, "serie": serial, "debut_utc": now(),
                "adb": run([*adb, "version"]).stdout.decode(errors="replace").strip(), "elements": []}
    base = [*adb, "-s", serial]

    def store(name, command, args):
        started = now()
        try:
            result = run([*base, *args])
            code, data, error = result.returncode, result.stdout, result.stderr
        except subprocess.TimeoutExpired:
            code, data, error = -1, b"", b"delai depasse"
        entry = {"commande": command, "debut_utc": started, "code": code}
        if code == 0 and data:
            (out / name).write_bytes(data)
            entry.update(fichier=name, taille=len(data), sha256=hashlib.sha256(data).hexdigest())
        else:
            entry["echec"] = error.decode(errors="replace").strip() or "aucune sortie"
        manifest["elements"].append(entry)

    for name, command in COMMANDS.items():
        store(name, command, ["shell", command])
    if root:
        store("packages.xml", "su -c cat /data/system/packages.xml",
              ["shell", "su -c " + shlex.quote("cat /data/system/packages.xml")])
    else:
        manifest["elements"].append({"commande": "/data/system/packages.xml", "echec": "non collecté : accès root requis (--root)"})

    for index, remote in enumerate(pulls, 1):
        target = out / "fichiers" / f"{index:02d}"
        target.mkdir(parents=True)
        result = run([*base, "pull", "-a", remote, str(target)], timeout=None)
        entry = {"commande": f"pull -a {remote}", "code": result.returncode}
        if result.returncode:
            entry["echec"] = result.stderr.decode(errors="replace").strip()
        manifest["elements"].append(entry)
        for path in sorted(p for p in target.rglob("*") if p.is_file()):
            manifest["elements"].append({"fichier": path.relative_to(out).as_posix(), "source": remote,
                                         "taille": path.stat().st_size, "sha256": sha256(path)})

    manifest["fin_utc"] = now()
    path = out / "manifest.json"
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    (out / "manifest.sha256").write_text(f"{sha256(path)}  manifest.json\n", encoding="utf-8")
    return manifest


def verify(out):
    """Rend la liste des écarts entre le dossier et son manifeste."""
    out = Path(out)
    problems = []
    expected = (out / "manifest.sha256").read_text(encoding="utf-8").split()[0]
    if sha256(out / "manifest.json") != expected:
        problems.append("manifest.json modifié")
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    for item in manifest["elements"]:
        if "sha256" in item:
            path = out / item["fichier"]
            if not path.is_file():
                problems.append(f"manquant : {item['fichier']}")
            elif sha256(path) != item["sha256"]:
                problems.append(f"modifié : {item['fichier']}")
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("sortie", help="dossier de destination (vide)")
    parser.add_argument("--verify", action="store_true", help="contrôle un dossier déjà acquis")
    parser.add_argument("--authorized", action="store_true", help="atteste que vous êtes autorisé à analyser cet appareil")
    parser.add_argument("--adb", default="adb")
    parser.add_argument("--serial")
    parser.add_argument("--root", action="store_true", help="tente packages.xml via su (appareil déjà rooté)")
    parser.add_argument("--pull", action="append", default=[], help="chemin à copier, ex. /sdcard/DCIM (répétable)")
    parser.add_argument("--operator", default="")
    parser.add_argument("--case", default="")
    args = parser.parse_args()
    try:
        if args.verify:
            problems = verify(args.sortie)
            print("\n".join(problems) if problems else "Intégrité vérifiée.")
            sys.exit(1 if problems else 0)
        if not args.authorized:
            sys.exit("Ajoutez --authorized pour attester que vous êtes autorisé à analyser cet appareil.")
        manifest = acquire(args.sortie, (args.adb,), args.serial, args.root, args.pull, args.operator, args.case)
    except (OSError, ValueError) as error:
        sys.exit(f"Erreur : {error}")
    failed = sum(1 for e in manifest["elements"] if "echec" in e)
    print(f"Terminé : {len(manifest['elements'])} éléments, dont {failed} non collecté(s). Voir manifest.json.")


if __name__ == "__main__":
    main()
