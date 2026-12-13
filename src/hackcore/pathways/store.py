"""Borradores y versiones TO-BE en disco, fuera de Git (``HACK_PATHWAYS_DIR``).

Un borrador guarda la **referencia original congelada** (con su huella, que se comprueba al cargar),
la propuesta de trabajo (se persiste tras cada operación) y versiones inmutables numeradas.
Escritura atómica y bloqueo por fichero; concurrencia optimista con ``revision``.
"""

from __future__ import annotations

import json
import os
import re
import stat
import tempfile
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from hackcore import config
from hackcore.pathways.model import PathwayError, fingerprint, validate
from hackcore.pathways.ops import apply_operation

DIR_ENV = "HACK_PATHWAYS_DIR"
DRAFT_SCHEMA = "pathway-draft.v1"
_DRAFT_ID = re.compile(r"^d-[0-9a-f]{12}$")
MAX_VERSIONS = 200


def _root() -> Path:
    config.load_dotenv()  # un valor definido solo en .env no depende de otra petición previa
    raw = (os.environ.get(DIR_ENV) or "").strip()
    path = Path(raw).expanduser() if raw else None
    if path is None or not path.is_absolute() or not path.is_dir() or path.is_symlink():
        raise PathwayError("store_unavailable")
    path = path.resolve()
    if any((p / ".git").exists() for p in (path, *path.parents)):
        raise PathwayError("store_unavailable")
    return path


def configured() -> bool:
    try:
        _root()
    except PathwayError:
        return False
    return True


def _path(draft_id: str) -> Path:
    if not isinstance(draft_id, str) or not _DRAFT_ID.match(draft_id):
        raise PathwayError("unknown_draft")
    return _root() / f"{draft_id}.json"


def _existing(draft_id: str) -> Path:
    """Ruta de un borrador que existe (así no se crean ficheros de bloqueo para ids inventados)."""
    path = _path(draft_id)
    if not path.is_file():
        raise PathwayError("unknown_draft")
    return path


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _read(path: Path) -> dict[str, Any]:
    try:
        if not stat.S_ISREG(path.lstat().st_mode):
            raise PathwayError("unknown_draft")
        data = json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        raise PathwayError("unknown_draft") from None
    except (OSError, ValueError):
        raise PathwayError("invalid_shape") from None
    if not isinstance(data, dict) or data.get("schema") != DRAFT_SCHEMA:
        raise PathwayError("unsupported_schema")
    try:
        base = data["base"]
        valid = (
            isinstance(data["id"], str)
            and isinstance(data["name"], str)
            and isinstance(data["revision"], int)
            and isinstance(data["working"], dict)
            and isinstance(data["versions"], list)
            and all(isinstance(v, dict) for v in data["versions"])
            and isinstance(base["proposal"], dict)
            and isinstance(base["proposal_fingerprint"], str)
        )
        if not valid:
            raise PathwayError("invalid_shape")
        if fingerprint(base["proposal"]) != base["proposal_fingerprint"]:
            raise PathwayError("invalid_base")  # la referencia congelada fue alterada
    except (KeyError, TypeError):
        raise PathwayError("invalid_shape") from None
    return data


def _write(path: Path, data: dict[str, Any]) -> None:
    """Escritura atómica: temporal nuevo (0600) en el mismo directorio, fsync y reemplazo."""
    fd, name = tempfile.mkstemp(prefix=".d-", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=1, sort_keys=True)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(name, path)
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise


class _Locked:
    def __init__(self, path: Path):
        self.path = path

    def __enter__(self) -> None:
        self.fd = os.open(
            self.path.with_suffix(".lock"),
            os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0),
            0o600,
        )
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(self.fd, msvcrt.LK_LOCK, 1)
            else:
                import fcntl

                fcntl.flock(self.fd, fcntl.LOCK_EX)
        except BaseException:
            os.close(self.fd)
            raise

    def __exit__(self, *exc: object) -> None:
        os.close(self.fd)


def create_draft(reference_proposal: dict[str, Any], name: str) -> dict[str, Any]:
    """Crea un borrador a partir de la propuesta inicial derivada de la referencia."""
    draft_id = f"d-{uuid.uuid4().hex[:12]}"
    frozen = json.loads(json.dumps(reference_proposal))
    data = {
        "schema": DRAFT_SCHEMA,
        "id": draft_id,
        "name": (name or "Borrador TO-BE").strip()[:80] or "Borrador TO-BE",
        "created_utc": _now(),
        "updated_utc": _now(),
        "base": {"proposal": frozen, "proposal_fingerprint": fingerprint(frozen)},
        "revision": 0,
        "working": json.loads(json.dumps(frozen)),
        "versions": [],
    }
    path = _path(draft_id)
    with _Locked(path):
        _write(path, data)
    return data


def list_drafts() -> list[dict[str, Any]]:
    out = []
    for file in sorted(_root().glob("d-*.json")):
        try:
            d = _read(file)
        except PathwayError:
            continue
        out.append(summary(d))
    return sorted(out, key=lambda d: d["updated_utc"], reverse=True)


def summary(d: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": d["id"],
        "name": d["name"],
        "created_utc": d["created_utc"],
        "updated_utc": d["updated_utc"],
        "revision": d["revision"],
        "versions": len(d["versions"]),
    }


def load_draft(draft_id: str) -> dict[str, Any]:
    return _read(_path(draft_id))


def _check_revision(d: dict[str, Any], expected: int | None) -> None:
    if expected is not None and expected != d["revision"]:
        raise PathwayError("revision_conflict")


def apply(
    draft_id: str, op: dict[str, Any], expected_revision: int | None
) -> tuple[dict[str, Any], list[str]]:
    path = _existing(draft_id)
    with _Locked(path):
        d = _read(path)
        _check_revision(d, expected_revision)
        working, notes = apply_operation(d["working"], op)
        d.update(working=working, revision=d["revision"] + 1, updated_utc=_now())
        _write(path, d)
    return d, notes


def save_version(draft_id: str, note: str, expected_revision: int | None) -> dict[str, Any]:
    path = _existing(draft_id)
    with _Locked(path):
        d = _read(path)
        _check_revision(d, expected_revision)
        if not validate(d["working"])["valid"]:
            raise PathwayError("version_not_valid")  # solo se versionan propuestas íntegras
        if len(d["versions"]) >= MAX_VERSIONS:
            raise PathwayError("invalid_operation")
        snapshot = json.loads(json.dumps(d["working"]))
        version = {
            "version": len(d["versions"]) + 1,
            "saved_utc": _now(),
            "note": (note or "").strip()[:300],
            "fingerprint": fingerprint(snapshot),
            "proposal": snapshot,
        }
        d["versions"].append(version)
        d["updated_utc"] = _now()
        _write(path, d)
    return version


def get_version(draft_id: str, number: int) -> dict[str, Any]:
    d = load_draft(draft_id)
    for v in d["versions"]:
        if v["version"] == number:
            if fingerprint(v["proposal"]) != v["fingerprint"]:
                raise PathwayError("invalid_shape")
            return v
    raise PathwayError("unknown_version")


def restore_version(draft_id: str, number: int, expected_revision: int | None) -> dict[str, Any]:
    """La propuesta de trabajo pasa a ser una copia de la versión; las versiones no se tocan."""
    path = _existing(draft_id)
    with _Locked(path):
        d = _read(path)
        _check_revision(d, expected_revision)
        match = next((v for v in d["versions"] if v["version"] == number), None)
        if match is None:
            raise PathwayError("unknown_version")
        if fingerprint(match["proposal"]) != match["fingerprint"]:
            raise PathwayError("invalid_shape")  # versión alterada: no se restaura
        d.update(
            working=json.loads(json.dumps(match["proposal"])),
            revision=d["revision"] + 1,
            updated_utc=_now(),
        )
        _write(path, d)
    return d
