"""Raíces autorizadas sin enlaces (`hackcore.documents.safety`), que usa `data/sources.py`."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from hackcore.documents import DocumentError, safety


# --- enlaces en la raíz autorizada ---------------------------------------------------------
def _make_link(kind: str, link: Path, target: Path) -> None:
    if kind == "junction":
        if sys.platform != "win32":
            pytest.skip("las junctions son de Windows")
        made = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(link), str(target)], capture_output=True
        )
        if made.returncode != 0:
            pytest.skip("no se pudo crear la junction")
        return
    try:
        link.symlink_to(target, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("sin privilegios para crear enlaces simbólicos en esta plataforma")


@pytest.fixture(params=["symlink", "junction"])
def linked(request, tmp_path):
    """(enlace, destino): `enlace` apunta a una carpeta real que contiene `sub`."""
    base = tmp_path.resolve()
    target = base / "real"
    (target / "sub").mkdir(parents=True)
    link = base / "link"
    _make_link(request.param, link, target)
    return link, target


@pytest.mark.parametrize("suffix", ["", "sub", "../real"])
def test_root_rejects_links_in_any_component(linked, suffix):
    link, _ = linked
    with pytest.raises(DocumentError) as err:
        safety.resolve_root(link / suffix)
    assert err.value.reason == "symlink"


def test_root_rejects_dangling_link(linked):
    link, target = linked
    (target / "sub").rmdir()
    target.rmdir()
    with pytest.raises(DocumentError) as err:
        safety.resolve_root(link)
    assert err.value.reason == "symlink"


def test_root_without_links_is_accepted(linked):
    _, target = linked
    assert safety.resolve_root(target / "sub") == target / "sub"
