"""Rebuild config/labconfig/page_config.json from the files in brand/:
brand.json (the name), logo.svg, logo-small.svg (the browser tab icon) and logo-busy.svg
(the tab icon while code runs).

Run this after changing the name or the logo, then reinstall the distribution:
    python make_branding.py
    pip install .
"""
import json
from pathlib import Path
from urllib.parse import quote

here = Path(__file__).parent
brand = json.loads((here / "brand" / "brand.json").read_text(encoding="utf-8"))


def data_url(name):
    svg = (here / "brand" / name).read_text(encoding="utf-8")
    return "data:image/svg+xml," + quote(" ".join(svg.split()))


page_config = {
    "courseKitBrandName": brand["name"],
    "courseKitLogo": data_url("logo.svg"),
    "courseKitFavicon": data_url("logo-small.svg"),
    "courseKitFaviconBusy": data_url("logo-busy.svg"),
}
out = here / "config" / "labconfig" / "page_config.json"
out.write_text(json.dumps(page_config, indent=2) + "\n", encoding="utf-8")
print(f"Wrote {out}")
