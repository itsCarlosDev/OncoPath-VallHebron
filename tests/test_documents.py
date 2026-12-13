"""Ingesta documental (hackcore.documents). Casi todo corre con un conversor falso: el extra
opcional `docs` no es necesario. Las pruebas de conversión real se saltan si falta MarkItDown."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from hackcore.config import REPO_ROOT
from hackcore.documents import (
    DocumentError,
    DocumentStore,
    outline,
    safety,
    section,
    service,
    settings_from_env,
)

LONG = "# Titulo\n\nUn parrafo suficientemente largo para superar el umbral minimo.\n"


class FakeConverter:
    def __init__(self, text: str = LONG, identity: str = "fake==1") -> None:
        self.text, self.identity, self.calls = text, identity, 0

    def convert(self, path: Path, extension: str) -> str:
        self.calls += 1
        return self.text


def _docx_bytes(paragraph: str = "Hola mundo desde un DOCX sintetico") -> bytes:
    """DOCX mínimo (OOXML a mano) con un encabezado, un párrafo y una tabla."""
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    parts = {
        "[Content_Types].xml": (
            '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/'
            'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-'
            'package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-'
            'officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/'
            'styles.xml" ContentType="application/vnd.openxmlformats-officedocument.'
            'wordprocessingml.styles+xml"/></Types>'
        ),
        "_rels/.rels": (
            '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/'
            'package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.'
            'openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="word/document.xml"/></Relationships>'
        ),
        "word/_rels/document.xml.rels": (
            '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/'
            'package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.'
            'openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            "</Relationships>"
        ),
        "word/styles.xml": (
            f'<?xml version="1.0"?><w:styles {ns}><w:style w:type="paragraph" '
            'w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>'
        ),
        "word/document.xml": (
            f'<?xml version="1.0"?><w:document {ns}><w:body>'
            '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Informe sintetico</w:t>'
            f"</w:r></w:p><w:p><w:r><w:t>{paragraph}</w:t></w:r></w:p>"
            "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r>"
            "<w:t>b</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p>"
            "</w:tc><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"
            "</w:body></w:document>"
        ),
    }
    import io

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in parts.items():
            archive.writestr(name, content)
    return buffer.getvalue()


def _pdf_bytes(text: str = "Texto de un PDF sintetico para la prueba") -> bytes:
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for number, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode()
    out += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return bytes(out)


def _fake_ooxml(name: str) -> bytes:
    import io

    buffer = io.BytesIO()
    main = "word/document.xml" if name.endswith(".docx") else "ppt/presentation.xml"
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr(main, "<x/>")
    return buffer.getvalue()


@pytest.fixture
def env(tmp_path):
    root = tmp_path / "data"
    root.mkdir()
    out = root / "documents"

    def store(converter=None, **kwargs):
        return DocumentStore(out, [root.resolve()], converter or FakeConverter(), **kwargs)

    return root, out, store


def _put(root: Path, name: str, data: bytes) -> Path:
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


# --- conversión y procedencia ------------------------------------------------------------
def test_convert_writes_markdown_and_provenance(env):
    root, out, store = env
    src = _put(root, "inbox/a.docx", _fake_ooxml("a.docx"))
    res = store().convert(src)
    assert res.status == "converted"
    assert res.markdown_path.read_text(encoding="utf-8").startswith("# Titulo")
    meta = res.meta
    assert meta["source_sha256"] == _sha(src) and meta["id"] == _sha(src)[:16]
    assert meta["source"] == "inbox/a.docx" and meta["format"] == "docx"
    assert meta["converter"] == "fake==1" and meta["status"] == "ok"
    assert str(root) not in json.dumps(meta)  # sin rutas absolutas
    index = json.loads((out / "index.json").read_text(encoding="utf-8"))
    assert [d["id"] for d in index["documents"]] == [meta["id"]]
    assert "NO CONFIABLES" in index["notice"]


def test_relative_path_is_resolved_against_roots(env):
    root, _, store = env
    _put(root, "x/a.pdf", _pdf_bytes())
    assert store().convert("x/a.pdf").status == "converted"


def test_originals_are_preserved(env):
    root, _, store = env
    src = _put(root, "a.pdf", _pdf_bytes())
    before = (_sha(src), src.stat().st_mtime_ns, sorted(p.name for p in root.iterdir()))
    store().convert(src)
    store().convert(src)
    assert (_sha(src), src.stat().st_mtime_ns) == before[:2]
    assert not list(root.glob("*.md"))


# --- caché ---------------------------------------------------------------------------------
def test_cache_is_reused_and_survives_new_store(env):
    root, _, store = env
    src = _put(root, "a.pdf", _pdf_bytes())
    conv = FakeConverter()
    assert store(conv).convert(src).status == "converted"
    assert store(conv).convert(src).status == "cached"
    assert conv.calls == 1


def test_cache_invalidated_by_converter_version_config_and_content(env):
    root, _, store = env
    src = _put(root, "a.pdf", _pdf_bytes())
    conv = FakeConverter()
    store(conv).convert(src)
    assert store(FakeConverter(identity="fake==2")).convert(src).status == "converted"
    assert store(conv, min_chars=5).convert(src).status == "converted"
    src.write_bytes(_pdf_bytes("Otro contenido distinto del documento sintetico"))
    assert store(conv, min_chars=5).convert(src).status == "converted"


def test_tampered_cache_is_rebuilt(env):
    root, _, store = env
    src = _put(root, "a.pdf", _pdf_bytes())
    res = store().convert(src)
    res.markdown_path.write_text("contenido alterado", encoding="utf-8")
    again = store().convert(src)
    assert again.status == "converted"
    assert again.markdown_path.read_text(encoding="utf-8").startswith("# Titulo")


def test_same_content_other_name_shares_entry_and_lists_sources(env):
    root, _, store = env
    data = _pdf_bytes()
    first, second = _put(root, "a.pdf", data), _put(root, "copy/b.pdf", data)
    store().convert(first)
    assert store().convert(second).status == "cached"
    assert store().list_documents()[0]["sources"] == ["a.pdf", "copy/b.pdf"]


# --- rutas ---------------------------------------------------------------------------------
def test_rejects_paths_outside_authorized_roots(env, tmp_path):
    _, _, store = env
    outside = tmp_path / "outside.pdf"
    outside.write_bytes(_pdf_bytes())
    with pytest.raises(DocumentError) as err:
        store().convert(outside)
    assert err.value.reason == "outside-root"
    with pytest.raises(DocumentError) as err:
        store().convert("../outside.pdf")
    assert err.value.reason in {"outside-root", "not-found"}


def test_rejects_prefix_sibling_of_root(env, tmp_path):
    root, _, store = env
    sibling = tmp_path / "data-evil"
    sibling.mkdir()
    (sibling / "a.pdf").write_bytes(_pdf_bytes())
    with pytest.raises(DocumentError) as err:
        store().convert(sibling / "a.pdf")
    assert err.value.reason == "outside-root"


def test_rejects_symlinked_file_and_directory(env, tmp_path):
    root, _, store = env
    target_dir = tmp_path / "secret"
    target_dir.mkdir()
    (target_dir / "s.pdf").write_bytes(_pdf_bytes())
    try:
        (root / "link.pdf").symlink_to(target_dir / "s.pdf")
        (root / "linkdir").symlink_to(target_dir, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("sin privilegios para crear enlaces simbólicos en esta plataforma")
    for candidate in ("link.pdf", "linkdir/s.pdf"):
        with pytest.raises(DocumentError) as err:
            store().convert(root / candidate)
        assert err.value.reason == "symlink"
        with pytest.raises(DocumentError) as err:
            store().convert(candidate)
        assert err.value.reason == "symlink"


@pytest.mark.skipif(sys.platform != "win32", reason="las junctions son de Windows")
def test_rejects_junction(env, tmp_path):
    root, _, store = env
    target_dir = tmp_path / "secret"
    target_dir.mkdir()
    (target_dir / "s.pdf").write_bytes(_pdf_bytes())
    made = subprocess.run(
        ["cmd", "/c", "mklink", "/J", str(root / "junc"), str(target_dir)],
        capture_output=True,
    )
    if made.returncode != 0:
        pytest.skip("no se pudo crear la junction")
    with pytest.raises(DocumentError) as err:
        store().convert(root / "junc" / "s.pdf")
    assert err.value.reason == "symlink"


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


@pytest.mark.parametrize("source", ["data-root", "input-dirs", "extra-roots"])
def test_settings_reject_linked_roots(linked, monkeypatch, source):
    link, target = linked
    monkeypatch.setattr(service, "load_dotenv", lambda *a, **k: None)
    monkeypatch.delenv("HACK_DOCS_INPUT_DIRS", raising=False)
    monkeypatch.setenv("HACK_DATA_ROOT", str(target))
    extra = []
    if source == "data-root":
        monkeypatch.setenv("HACK_DATA_ROOT", str(link / "sub"))
    elif source == "input-dirs":
        monkeypatch.setenv("HACK_DOCS_INPUT_DIRS", str(link / "sub"))
    else:
        extra = [link / "sub"]
    with pytest.raises(DocumentError) as err:
        settings_from_env(extra)
    assert err.value.reason == "symlink"


# --- errores explícitos --------------------------------------------------------------------
@pytest.mark.parametrize(
    ("name", "data", "reason"),
    [
        ("empty.pdf", b"", "empty"),
        ("bad.pdf", b"esto no es un pdf", "corrupt"),
        ("bad.docx", b"not a zip", "corrupt"),
        ("bad.pptx", b"not a zip", "corrupt"),
        ("notes.txt", b"hola", "unsupported"),
        ("noext", b"hola", "unsupported"),
        ("data.xlsx", b"PK", "tabular"),
        ("data.csv", b"a,b\n1,2\n", "tabular"),
    ],
)
def test_explicit_errors(env, name, data, reason):
    root, out, store = env
    conv = FakeConverter()
    with pytest.raises(DocumentError) as err:
        store(conv).convert(_put(root, name, data))
    assert err.value.reason == reason
    assert conv.calls == 0 and not out.exists()
    if reason == "tabular":
        assert "CF-016" in str(err.value)


def test_ooxml_missing_main_part_is_corrupt(env):
    root, _, store = env
    import io

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
    with pytest.raises(DocumentError) as err:
        store().convert(_put(root, "x.docx", buffer.getvalue()))
    assert err.value.reason == "corrupt"


def test_zip_bomb_and_size_limits(env, monkeypatch):
    root, _, store = env
    import io

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", "<x/>")
        archive.writestr("word/big.bin", b"\0" * 5_000_000)
    with pytest.raises(DocumentError) as err:
        store().convert(_put(root, "bomb.docx", buffer.getvalue()))
    assert err.value.reason == "zip-bomb"
    monkeypatch.setattr("hackcore.documents.safety.MAX_BYTES", 10)
    with pytest.raises(DocumentError) as err:
        store().convert(_put(root, "big.pdf", _pdf_bytes()))
    assert err.value.reason == "too-large"


def test_insufficient_extraction_is_an_error_and_not_cached(env):
    root, out, store = env
    src = _put(root, "scan.pdf", _pdf_bytes())
    with pytest.raises(DocumentError) as err:
        store(FakeConverter("  \n \n")).convert(src)
    assert err.value.reason == "insufficient"
    assert not (out / "md").exists() and not (out / "index.json").exists()


def test_converter_failure_does_not_leak_content(env):
    root, _, store = env

    class Boom(FakeConverter):
        def convert(self, path, extension):
            raise ValueError("SECRETO-DEL-DOCUMENTO")

    with pytest.raises(DocumentError) as err:
        store(Boom()).convert(_put(root, "a.pdf", _pdf_bytes()))
    assert err.value.reason == "conversion-failed"
    assert "SECRETO" not in str(err.value) and err.value.__cause__ is not None


# --- escritura atómica ---------------------------------------------------------------------
def test_failed_write_leaves_no_partial_files(env, monkeypatch):
    root, out, store = env
    src = _put(root, "a.pdf", _pdf_bytes())

    def fail(*_args, **_kwargs):
        raise OSError("disco lleno")

    monkeypatch.setattr(service.os, "replace", fail)
    with pytest.raises(OSError):
        store().convert(src)
    leftovers = [p for p in out.rglob("*") if p.is_file()] if out.exists() else []
    assert leftovers == []


# --- configuración y filtraciones ----------------------------------------------------------
def test_settings_require_data_root_outside_repo(tmp_path, monkeypatch):
    monkeypatch.delenv("HACK_DATA_ROOT", raising=False)
    monkeypatch.setattr(service, "load_dotenv", lambda *a, **k: None)
    with pytest.raises(DocumentError) as err:
        settings_from_env()
    assert err.value.reason == "no-data-root"
    inside = REPO_ROOT / "tests"
    monkeypatch.setenv("HACK_DATA_ROOT", str(inside))
    with pytest.raises(DocumentError) as err:
        settings_from_env()
    assert err.value.reason == "root-in-repo"
    monkeypatch.setenv("HACK_DATA_ROOT", str(tmp_path))
    extra = tmp_path / "extra"
    extra.mkdir()
    monkeypatch.setenv("HACK_DOCS_INPUT_DIRS", str(extra))
    cfg = settings_from_env()
    assert cfg.out_dir == tmp_path.resolve() / "documents"
    assert extra.resolve() in cfg.roots


def test_package_imports_without_markitdown():
    code = (
        "import sys; sys.modules['markitdown'] = None; "
        "import hackcore.documents as d; d.DocumentStore; print('ok')"
    )
    done = subprocess.run([sys.executable, "-I", "-c", code], capture_output=True, text=True)
    assert done.stdout.strip() == "ok", done.stderr


def test_missing_extra_gives_actionable_error(monkeypatch):
    def not_found(_name):
        raise service.metadata.PackageNotFoundError

    monkeypatch.setattr(service.metadata, "version", not_found)
    with pytest.raises(DocumentError) as err:
        service.MarkItDownConverter()
    assert err.value.reason == "missing-extra" and "--extra docs" in str(err.value)


# --- acceso selectivo ----------------------------------------------------------------------
SAMPLE = (
    "# Uno\n\nTexto uno.\n\n## Sub\n\nDentro de sub.\n\n# Dos\n\n```\n# no es titulo\n```\nFin.\n"
    "<!-- Slide number: 3 -->\n# Titulo de slide\nCuerpo\n"
)


def test_outline_and_section():
    titles = [(e["level"], e["title"]) for e in outline(SAMPLE)]
    assert titles == [(1, "Uno"), (2, "Sub"), (1, "Dos"), (0, "Slide 3"), (1, "Titulo de slide")]
    assert "Dentro de sub" in section(SAMPLE, "sub") and "Fin" not in section(SAMPLE, "sub")
    assert "Texto uno" in section(SAMPLE, "uno") and "Dos" not in section(SAMPLE, "uno")
    assert "Cuerpo" in section(SAMPLE, "slide 3")
    with pytest.raises(DocumentError):
        section(SAMPLE, "inexistente")


def test_read_rejects_path_like_ids(env):
    _, _, store = env
    for bad in ("../index", "a/b", "ZZ", ""):
        with pytest.raises(DocumentError) as err:
            store().read(bad)
        assert err.value.reason == "bad-id"
    with pytest.raises(DocumentError) as err:
        store().read("0" * 16)
    assert err.value.reason == "unknown-id"


# --- MarkItDown real (extra `docs`) --------------------------------------------------------
@pytest.fixture
def real(env):
    pytest.importorskip("markitdown")
    root, out, _ = env
    return root, DocumentStore(out, [root.resolve()])


def test_real_docx_keeps_heading_paragraph_and_table(real):
    root, store = real
    res = store.convert(_put(root, "a.docx", _docx_bytes()))
    text = res.markdown_path.read_text(encoding="utf-8")
    assert "# Informe sintetico" in text and "Hola mundo" in text
    assert "| a | b |" in text and "| 1 | 2 |" in text
    assert res.meta["converter"].startswith("markitdown==")


def test_real_pdf_extracts_text(real):
    root, store = real
    res = store.convert(_put(root, "a.pdf", _pdf_bytes()))
    assert "Texto de un PDF sintetico" in res.markdown_path.read_text(encoding="utf-8")


def test_real_pptx_keeps_slide_marker_and_title(real):
    pptx = pytest.importorskip("pptx")
    root, store = real
    deck = pptx.Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[1])
    slide.shapes.title.text = "Titulo diapositiva"
    slide.placeholders[1].text = "Cuerpo de la diapositiva sintetica"
    path = root / "a.pptx"
    deck.save(path)
    text = store.convert(path).markdown_path.read_text(encoding="utf-8")
    assert "Slide number: 1" in text and "# Titulo diapositiva" in text


def test_real_corrupt_docx_with_valid_zip_fails_explicitly(real):
    root, store = real
    with pytest.raises(DocumentError) as err:
        store.convert(_put(root, "x.docx", _fake_ooxml("x.docx")))
    assert err.value.reason in {"conversion-failed", "insufficient"}


def test_real_conversion_makes_no_network_calls(real, monkeypatch):
    import socket

    def blocked(*_args, **_kwargs):
        raise AssertionError("acceso a red durante la conversión")

    monkeypatch.setattr(socket.socket, "connect", blocked)
    monkeypatch.setattr(socket, "getaddrinfo", blocked)
    root, store = real
    store.convert(_put(root, "a.pdf", _pdf_bytes()))
    store.convert(_put(root, "a.docx", _docx_bytes()))


# --- CLI -----------------------------------------------------------------------------------
def _cli(tmp_path, *args):
    env = {**os.environ, "HACK_DATA_ROOT": str(tmp_path), "PYTHONUTF8": "1"}
    env.pop("HACK_DOCS_INPUT_DIRS", None)
    return subprocess.run(
        [sys.executable, str(REPO_ROOT / "scripts" / "documents.py"), *args],
        capture_output=True,
        text=True,
        env=env,
        cwd=tmp_path,
        encoding="utf-8",
    )
