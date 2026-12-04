"""Copy src/solarsim into web/pkg so the static demo can fetch it.

GitHub Pages and `python -m http.server` both serve `web/` as the site root.
The package is not committed under web/; this script rebuilds that copy.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "src" / "solarsim"
DEST_ROOT = ROOT / "web" / "pkg"
DEST = DEST_ROOT / "solarsim"


def main() -> None:
    if not SOURCE.is_dir():
        raise SystemExit(f"missing package source: {SOURCE}")
    if DEST_ROOT.exists():
        shutil.rmtree(DEST_ROOT)
    DEST.mkdir(parents=True)
    names: list[str] = []
    for path in sorted(SOURCE.glob("*.py")):
        shutil.copyfile(path, DEST / path.name)
        names.append(f"solarsim/{path.name}")
    if not names:
        raise SystemExit(f"no Python modules in {SOURCE}")
    (DEST_ROOT / "manifest.json").write_text(json.dumps(names, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
