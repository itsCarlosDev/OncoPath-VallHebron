"""Servicio local de administración de datos: Excel de decisiones -> reglas -> cargas CSV.

Todo vive bajo ``HACK_INGESTION_DIR`` (ruta absoluta, existente y fuera de Git). Los originales
subidos se guardan tal cual por su sha256 y nunca se modifican. Las vistas confirmadas
(``prestaciones_clasificadas.csv``) son la fuente única que consumen el explorador, los
recorridos y el comparador, que excluyen ``QC_DECISION=exclude``.
"""

from __future__ import annotations

import json
import os
import re
import shutil
from collections import Counter
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile, mkdtemp
from typing import Any
from uuid import uuid4

from hackcore.data.ingestion.excel import read_marked_rows
from hackcore.data.ingestion.loads import MODES, plan
from hackcore.data.ingestion.rules import (
    DEFAULT_KEY_FIELDS,
    EXCLUDE,
    KEEP,
    REVIEW,
    SOURCE_COLUMN,
    ImportRecord,
    IngestionError,
    RuleStore,
    classify_row,
    derive_rules,
    read_rows,
    sha256_bytes,
    sha256_file,
    write_views,
)

WORK_ENV = "HACK_INGESTION_DIR"
# Si se define (ISO 8601), solo está activa una importación confirmada desde ese instante.
SINCE_ENV = "HACK_INGESTION_ACTIVE_SINCE"
MAX_UPLOAD_BYTES = 128 * 1024 * 1024
DECISIONS = (KEEP, EXCLUDE, REVIEW)
_SHA = re.compile(r"^[0-9a-f]{16,64}$")


class IngestionUnavailable(IngestionError):
    """El directorio de trabajo no está configurado."""


def work_dir() -> Path:
    raw = (os.environ.get(WORK_ENV) or "").strip()
    path = Path(raw).expanduser() if raw else None
    if path is None or not path.is_absolute() or not path.is_dir() or path.is_symlink():
        raise IngestionUnavailable(f"Configura {WORK_ENV} con una carpeta local existente.")
    if any((p / ".git").exists() for p in (path, *path.parents)):
        raise IngestionError("La carpeta de trabajo debe estar fuera de Git.")
    return path.resolve()


def _sub(name: str) -> Path:
    path = work_dir() / name
    path.mkdir(exist_ok=True)
    return path


def store() -> RuleStore:
    return RuleStore(work_dir() / "rules.json")


def _check_sha(value: str) -> str:
    if not _SHA.match(value or ""):
        raise IngestionError("Identificador no válido.")
    return value


def _labels(key: str) -> list[str]:
    return json.loads(key)


def _draft_path(sha: str) -> Path:
    return _sub("drafts") / f"{_check_sha(sha)}.json"


def _save_atomic(path: Path, data: Any) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1, sort_keys=True), "utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def _groups(rules: dict[str, dict[str, Any]], search: str | None, limit: int) -> list[dict]:
    needle = (search or "").casefold()
    out = []
    for key, rule in sorted(rules.items()):
        labels = _labels(key)
        if needle and needle not in " ".join(labels):
            continue
        out.append(
            {
                "key": key,
                "labels": dict(zip(DEFAULT_KEY_FIELDS, labels, strict=False)),
                "decision": rule["decision"],
                "reason": rule["reason"],
                "votes": rule.get("votes", {}),
            }
        )
        if len(out) >= limit:
            break
    return out


def _summary(rules: dict[str, dict[str, Any]]) -> dict[str, int]:
    counts = Counter(r["decision"] for r in rules.values())
    return {d: counts.get(d, 0) for d in DECISIONS}


def stage_excel(data: bytes, name: str, sheet: str | None = None) -> dict[str, Any]:
    if not data:
        raise IngestionError("El fichero está vacío.")
    sha = sha256_bytes(data)
    draft_id = sha if sheet is None else sha256_bytes(f"{sha}:{sheet}".encode())
    path = _sub("excels") / f"{sha}.xlsx"
    with store()._lock():
        draft_path = _draft_path(draft_id)
        if not draft_path.is_file():
            archived = path.is_file()
            _archive(path, data)
            try:
                marked = list(read_marked_rows(path, sheet=sheet))
            except Exception:
                if not archived:
                    path.unlink(missing_ok=True)
                raise
            draft = {
                "sha256": sha,
                "name": Path(name).name[:120],
                "rules": derive_rules(marked),
                "edited": [],
                "colors": dict(Counter(state for _, state in marked)),
            }
            _save_atomic(draft_path, draft)
    return preview(draft_id)


def preview(sha: str, search: str | None = None, limit: int = 200) -> dict[str, Any]:
    path = _draft_path(sha)
    if not path.is_file():
        raise IngestionError("Excel desconocido: súbelo de nuevo.")
    draft = json.loads(path.read_text("utf-8"))
    rules = draft["rules"]
    votes = Counter()
    for rule in rules.values():
        votes.update(rule.get("votes", {}))
    return {
        "sha256": sha,
        "name": draft["name"],
        "rows_by_color": draft.get("colors", {}),
        "rows_by_decision": dict(votes),
        "rules_by_decision": _summary(rules),
        "edited": len(draft["edited"]),
        "groups_total": len(rules),
        "groups": _groups(rules, search, max(1, min(limit, 500))),
    }


def set_decision(sha: str, key: str, decision: str) -> dict[str, Any]:
    if decision not in DECISIONS:
        raise IngestionError("Decisión no válida.")
    path = _draft_path(sha)
    with store()._lock():
        if not path.is_file():
            raise IngestionError("Excel desconocido: súbelo de nuevo.")
        draft = json.loads(path.read_text("utf-8"))
        if key not in draft["rules"]:
            raise IngestionError("Combinación desconocida.")
        rule = draft["rules"][key]
        if rule["decision"] != decision or rule["reason"] != "manual_review":
            draft["revision"] = draft.get("revision", 0) + 1
        rule.update(decision=decision, reason="manual_review")
        if key not in draft["edited"]:
            draft["edited"].append(key)
        _save_atomic(path, draft)
    return {"key": key, "decision": decision, "edited": len(draft["edited"])}


def confirm_excel(sha: str, note: str = "") -> dict[str, Any]:
    path = _draft_path(sha)
    if not path.is_file():
        raise IngestionError("Excel desconocido: súbelo de nuevo.")
    draft = json.loads(path.read_text("utf-8"))
    version, created = store().add_version(
        draft["rules"],
        source_sha256=draft["sha256"],
        source_name=draft["name"],
        note=note[:300],
        draft=(sha, draft.get("revision", 0)),
    )
    return {"version": version["version"], "created": created, **_version_info(version)}


def _version_info(v: dict[str, Any]) -> dict[str, Any]:
    return {
        "version": v["version"],
        "created_utc": v["created_utc"],
        "source_name": v["source_name"],
        "note": v["note"],
        "changed_rules": v["changed_rules"],
        "rules_by_decision": _summary(v["rules"]),
        "rules_total": len(v["rules"]),
    }


def rules_overview(search: str | None = None, limit: int = 200) -> dict[str, Any]:
    versions = store().versions()
    latest = versions[-1] if versions else None
    return {
        "versions": [_version_info(v) for v in versions],
        "latest": _version_info(latest) if latest else None,
        "groups": _groups(latest["rules"], search, max(1, min(limit, 500))) if latest else [],
    }


def _record(rec: ImportRecord, data: dict) -> dict[str, Any]:
    latest = _latest(data)
    current, _ = _active(data)
    out = asdict(rec)
    out.pop("view_dir")
    out["active"] = rec.import_id == current
    out["stale"] = rec.status == "staged" and (
        (latest["version"] if latest else None) != rec.rule_version
        or rec.preview is None
        or rec.preview_token is None
        or rec.base_import_id != current
    )
    return out


def _latest(data: dict) -> dict | None:
    return data["rule_versions"][-1] if data["rule_versions"] else None


def _archive(path: Path, data: bytes) -> None:
    if path.exists():
        return
    with NamedTemporaryFile("wb", dir=path.parent, delete=False) as tmp:
        temp = Path(tmp.name)
        try:
            tmp.write(data)
        except BaseException:
            tmp.close()
            temp.unlink(missing_ok=True)
            raise
    try:
        os.chmod(temp, 0o600)
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def _prepare(rec: ImportRecord, path: Path, state: dict) -> list[dict]:
    rec.base_import_id, base = _active(state)
    rec.preview, selected, _ = plan(path, base, rec.mode)
    rec.preview_token = uuid4().hex
    version = _latest(state)
    rec.rule_version = version["version"] if version else None
    keys = version["key_fields"] if version else DEFAULT_KEY_FIELDS
    rules = version["rules"] if version else {}
    counts: Counter[str] = Counter()
    reasons: Counter[str] = Counter()
    pending: Counter[tuple[str, str]] = Counter()
    for number, row in read_rows(path, (), strict=True):
        if number not in selected:
            continue
        decision, reason, key = classify_row(row, rules, keys)
        counts[decision] += 1
        reasons[reason] += 1
        if decision == REVIEW and key is not None:
            pending[(key, reason)] += 1
    rec.counts, rec.reasons = dict(counts), dict(reasons)
    return [
        {
            "labels": dict(zip(DEFAULT_KEY_FIELDS, _labels(key), strict=False)),
            "reason": reason,
            "rows": n,
        }
        for (key, reason), n in pending.most_common(100)
    ]


def stage_csv(data: bytes, name: str, mode: str = "replace") -> dict[str, Any]:
    if not data:
        raise IngestionError("El fichero está vacío.")
    if mode not in MODES:
        raise IngestionError("Modo de importación no válido.")
    sha = sha256_bytes(data)
    path = _sub("csv") / f"{sha}.csv"
    rs = store()
    with rs._update() as state:
        imports = state["imports"]
        import_id = sha[:16] if mode == "replace" else sha256_bytes(f"{mode}:{sha}".encode())
        identical = [raw for raw in imports.values() if raw["sha256"] == sha]
        existing = imports.get(import_id) or next(
            (raw for raw in identical if raw["status"] == "confirmed"), None
        )
        if existing:
            return {
                "duplicate": True,
                "import": _record(ImportRecord(**existing), state),
                "review_groups": [],
            }
        _archive(path, data)
        rec = ImportRecord(
            import_id,
            sha,
            Path(name).name[:120],
            None,
            "staged",
            {},
            {},
            datetime.now(UTC).isoformat(),
            mode=mode,
        )
        review = _prepare(rec, path, state)
        imports[import_id] = asdict(rec)
        return {
            "duplicate": bool(identical),
            "import": _record(rec, state),
            "review_groups": review,
        }


def list_imports() -> list[dict[str, Any]]:
    state = store()._read()
    records = sorted(state["imports"].values(), key=lambda raw: raw["created_utc"])
    return [_record(ImportRecord(**raw), state) for raw in records]


def restage(import_id: str) -> dict[str, Any]:
    with store()._update() as state:
        rec = _in_state(state, import_id)
        if rec.status != "staged":
            raise IngestionError("Una importación confirmada es inmutable.")
        _prepare(rec, _original(rec), state)
        state["imports"][rec.import_id] = asdict(rec)
        return _record(rec, state)


def _in_state(state: dict, import_id: str) -> ImportRecord:
    raw = state["imports"].get(_check_sha(import_id))
    if raw is None:
        raise IngestionError("Importación desconocida.")
    return ImportRecord(**raw)


def _original(rec: ImportRecord) -> Path:
    path = _sub("csv") / f"{rec.sha256}.csv"
    if not path.is_file() or sha256_file(path) != rec.sha256:
        raise IngestionError("El archivo original cambió o ya no está disponible.")
    return path


def confirm_csv(import_id: str, preview_token: str) -> dict[str, Any]:
    rs = store()
    staging = None
    try:
        with rs._update() as state:
            rec = _in_state(state, import_id)
            if rec.status == "confirmed":
                return _record(rec, state)
            if _record(rec, state)["stale"] or rec.preview_token != preview_token:
                raise IngestionError("Actualiza la previsualización antes de confirmar.")
            if any(
                raw["sha256"] == rec.sha256 and raw["status"] == "confirmed"
                for raw in state["imports"].values()
            ):
                raise IngestionError("Este fichero idéntico ya se confirmó.")
            path = _original(rec)
            current, base = _active(state)
            preview, selected, removed = plan(path, base, rec.mode)
            if preview != rec.preview or preview["errors"]:
                raise IngestionError(" ".join(preview["errors"]) or "La previsualización cambió.")
            previous = ()
            if rec.mode != "replace" and base is not None:
                base_record = _in_state(state, current)
                previous = (
                    {SOURCE_COLUMN: base_record.sha256, **row}
                    for number, row in read_rows(base, (), strict=True)
                    if number not in removed
                )
            staging = Path(mkdtemp(prefix=f"{rec.import_id}-", dir=_sub("views")))
            counts = write_views(
                rs,
                import_id,
                path,
                staging / "data",
                selected=selected,
                previous_rows=previous,
                provenance=True,
            )
            if sum(counts.values()) != preview["result_rows"]:
                raise IngestionError("El resultado no coincide con la previsualización.")
            rec.status = "confirmed"
            rec.confirmed_utc = datetime.now(UTC).isoformat()
            rec.view_dir = staging.name
            state["imports"][rec.import_id] = asdict(rec)
            state["active_import_id"] = rec.import_id
            result = _record(rec, state)
    except Exception:
        if staging is not None:
            # A failed transition leaves the previously published view active.
            shutil.rmtree(staging)
        raise
    return result


def _moment(value: str | None) -> datetime:
    return datetime.fromisoformat(value) if value else datetime.min.replace(tzinfo=UTC)


def _active(state: dict) -> tuple[str | None, Path | None]:
    since = os.environ.get(SINCE_ENV)
    current = state.get("active_import_id")
    if current is not None:
        rec = _in_state(state, current)
        if since and _moment(rec.confirmed_utc) < _moment(since):
            return None, None
        path = work_dir() / "views" / rec.view_dir / "data" / "prestaciones_clasificadas.csv"
        if not path.is_file():
            raise IngestionError("Falta la vista de la importación activa.")
        return current, path
    if since:  # el manifiesto anterior no guarda fecha: cuenta como previo al arranque
        return None, None
    try:
        data = json.loads((work_dir() / "active_view.json").read_text("utf-8"))
        path = Path(data["path"])
    except FileNotFoundError:
        return None, None
    if not path.is_file():
        raise IngestionError("Falta la vista de la importación activa.")
    return data["import_id"], path


def active_view() -> Path | None:
    """Vista procesada activa, con lectura compatible del manifiesto anterior."""
    try:
        return _active(store()._read())[1]
    except IngestionUnavailable:
        return None
