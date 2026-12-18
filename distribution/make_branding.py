"""Rebuild config/labconfig/page_config.json from brand/brand.json and brand/logo.svg.

Run this after changing the name or the logo, then reinstall the distribution:
    python make_branding.py
    pip install .
"""
import json
from pathlib import Path
from urllib.parse import quote

here = Path(__file__).parent
brand = json.loads((here / "brand" / "brand.json").read_text(encoding="utf-8"))
svg = (here / "brand" / "logo.svg").read_text(encoding="utf-8")

page_config = {
    "courseKitBrandName": brand["name"],
    "courseKitLogo": "data:image/svg+xml," + quote(" ".join(svg.split())),
}
out = here / "config" / "labconfig" / "page_config.json"
out.write_text(json.dumps(page_config, indent=2) + "\n", encoding="utf-8")
print(f"Wrote {out}")
