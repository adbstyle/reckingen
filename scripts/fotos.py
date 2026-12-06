#!/usr/bin/env python3
"""Macht aus den Originalfotos schnelle Web-Bilder.

Liest jedes Bild in fotos-original/ und schreibt nach fotos/:
  <name>-480/960/1280/1600.avif und .webp
  (nur Grössen bis zur Originalbreite) und <name>-960.jpg als Rückfall.
Dazu fotos/fotos.js mit Breite, Höhe und Durchschnittsfarbe pro Bild,
damit die Seite Platz reservieren und einen Farbplatzhalter zeigen kann.

Braucht ImageMagick 7 (magick) mit AVIF- und WebP-Unterstützung.

    python3 scripts/fotos.py          # nur neue oder geänderte Bilder
    python3 scripts/fotos.py --alle   # alles neu rechnen
"""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "fotos-original"
OUT = ROOT / "fotos"
BREITEN = [480, 960, 1280, 1600]
MAX_BYTES = 260_000  # Obergrenze für ein 1600er-AVIF, kleinere anteilig
EXT = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".avif"}


def magick(*args):
    return subprocess.run(["magick", *map(str, args)], check=True,
                          capture_output=True, text=True).stdout.strip()


def info(path):
    w, h, c = magick(path, "-auto-orient", "-format", "%w %h ", "-write", "info:-",
                     "-flatten", "-resize", "1x1!", "-format", "#%[hex:u.p{0,0}]", "info:").split(" ", 2)
    return int(w), int(h), c.strip()[:7].lower()


def main():
    alle = "--alle" in sys.argv
    OUT.mkdir(exist_ok=True)
    manifest_path = OUT / "fotos.js"
    manifest = {}

    for src in sorted(SRC.iterdir()):
        if src.suffix.lower() not in EXT:
            continue
        name = src.stem
        w, h, farbe = info(src)
        breiten = [b for b in BREITEN if b < w] + [min(w, BREITEN[-1])]
        breiten = sorted(set(breiten))
        jpg = OUT / f"{name}-960.jpg"
        neu = alle or not jpg.exists() or jpg.stat().st_mtime < src.stat().st_mtime

        if neu:
            base = ["-auto-orient", "-background", "white", "-flatten", "-strip"]
            for b in breiten:
                # Grosse Bilder vertragen mehr Kompression, man sieht es nicht.
                qa, qw = ("50", "74") if b <= 960 else ("40", "66")
                ziel = OUT / f"{name}-{b}.avif"
                magick(src, *base, "-resize", f"{b}x>", "-quality", qa, ziel)
                # Sehr detailreiche Bilder (Wald, Wiese) nachkomprimieren.
                while ziel.stat().st_size > MAX_BYTES * b / 1600 and int(qa) > 26:
                    qa = str(int(qa) - 6)
                    magick(src, *base, "-resize", f"{b}x>", "-quality", qa, ziel)
                magick(src, *base, "-resize", f"{b}x>", "-quality", qw, "-define", "webp:method=6",
                       OUT / f"{name}-{b}.webp")
            magick(src, *base, "-resize", "960x>", "-sampling-factor", "4:2:0", "-interlace", "JPEG",
                   "-quality", "76", jpg)
            print(f"  {name}: {', '.join(map(str, breiten))}")

        hoehe = round(h * breiten[-1] / w)
        manifest[name] = {"w": breiten[-1], "h": hoehe, "c": farbe, "s": breiten}

    manifest_path.write_text(
        "// Automatisch erzeugt von scripts/fotos.py, nicht von Hand ändern.\n"
        "window.FOTOS = " + json.dumps(manifest, ensure_ascii=False, indent=1) + ";\n",
        encoding="utf-8")
    print(f"{len(manifest)} Bilder in fotos/fotos.js")


if __name__ == "__main__":
    main()
