"""Importa los recursos no redistribuibles desde una copia autorizada del proyecto original.

Uso: uv run --no-project python scripts/import_local_assets.py RUTA_AL_ORIGINAL
Los destinos están en .gitignore; no los versiones ni compartas sin permiso de sus titulares.
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = (
    "web/public/favicon.svg",
    "web/public/branding",
    "web/public/nody",
    "web/public/models/vall-hebron/vh2.glb",
)
MARKS = "web/src/brand/brandMarks.local.tsx"
START = '        <svg className="brand-intro__text"'
END = "      </div>\n    </div>\n  )\n}"


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    source = Path(sys.argv[1]).resolve()
    missing = [rel for rel in (*ASSETS, "web/src/App.tsx") if not (source / rel).exists()]
    if missing:
        raise SystemExit(f"El origen no contiene: {', '.join(missing)}")
    app = (source / "web/src/App.tsx").read_text(encoding="utf-8")
    start = app.find(START)
    end = app.find(END, start)
    if start < 0 or end < 0:
        raise SystemExit("No se encuentran los trazados del logotipo en el App.tsx de origen.")
    for rel in ASSETS:
        target = ROOT / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if (source / rel).is_dir():
            shutil.copytree(source / rel, target, dirs_exist_ok=True)
        else:
            shutil.copyfile(source / rel, target)
    marks = ROOT / MARKS
    marks.parent.mkdir(parents=True, exist_ok=True)
    marks.write_text(
        "// Trazados institucionales: recurso restringido, no versionar.\n"
        "export default function BrandMarks() {\n  return (\n    <>\n"
        + app[start:end]
        + "    </>\n  )\n}\n",
        encoding="utf-8",
        newline="\n",
    )
    print("Recursos locales importados. Recompila con: uv run --locked python start.py")


if __name__ == "__main__":
    main()
