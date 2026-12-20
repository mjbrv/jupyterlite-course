"""The shipped configuration files agree with their sources."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).parents[1]


def read_json(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def test_page_config_is_up_to_date_with_the_brand_files(tmp_path):
    """Fails when brand/ was edited without running make_branding.py."""
    import shutil

    shutil.copy(ROOT / "make_branding.py", tmp_path)
    shutil.copytree(ROOT / "brand", tmp_path / "brand")
    (tmp_path / "config" / "labconfig").mkdir(parents=True)
    subprocess.run([sys.executable, "make_branding.py"], cwd=tmp_path, check=True)
    generated = json.loads(
        (tmp_path / "config/labconfig/page_config.json").read_text(encoding="utf-8")
    )

    assert read_json("config/labconfig/page_config.json") == generated


def test_default_themes_exist_in_the_extension():
    """Fails when a theme is renamed in one place only."""
    source = (ROOT.parent / "extension/src/index.ts").read_text(encoding="utf-8")
    themes = read_json("config/settings/overrides.json")["@jupyterlab/apputils-extension:themes"]

    for key in ("theme", "preferred-light-theme", "preferred-dark-theme"):
        assert f"'{themes[key]}'" in source
