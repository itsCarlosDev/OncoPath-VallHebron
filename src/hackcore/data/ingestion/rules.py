"""Reglas por color (verde/rojo/amarillo) versionadas y aplicables a cargas futuras.

Semántica (alineada con ``limpiar_excel_colores.py``): verde = conservar, rojo = excluir de la
vista analítica, amarillo y cualquier otro estado = pendiente de revisión. El original nunca se
modifica; las salidas son vistas nuevas. Una combinación desconocida o contradictoria es siempre
``review``: no se inventan reglas clínicas.

Las claves de clasificación son candidatas (``DEFAULT_KEY_FIELDS``) hasta validarlas con el Excel
real. Se reutiliza el lector CSV de ``patient_journeys.adapters`` (JOURNEY-02 lo unificará).
"""

from __future__ import annotations

import csv
import hashlib
import json
import os
import re
import stat
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any

from hackcore.patient_journeys.adapters import read_delimited

KEEP, EXCLUDE, REVIEW = "keep", "exclude", "review"
COLOR_DECISIONS = {"VERDE": KEEP, "ROJO": EXCLUDE, "AMARILLO": REVIEW}
# Candidatas, pendientes de validar con el Excel real de los médicos.
DEFAULT_KEY_FIELDS = ("DESCR_PRESTACIO", "DESCR_UT_GESTORA", "DESCR_SERVEI_SOLICITANT")
# Contrato QC_* de limpieza_clinica_v2 que consume patient_journeys (adapters._QC_FIELDS).
QC_COLUMNS = ("QC_SOURCE_RECORD", "QC_DECISION", "QC_RULE_ID", "QC_REASON", "QC_SERVICE_USABLE")
SOURCE_COLUMN = "QC_SOURCE_SHA256"
_USABLE = {KEEP: "yes", EXCLUDE: "no", REVIEW: "unverified"}
# Recuperado de limpieza_clinica_v2.sap_scrub: un código SAP o un identificador numérico no es
# una entidad clínica y no debe separar ni fusionar combinaciones.
_SAP_TOKEN = re.compile(r"(?<![\w])VH[A-Z]{1,12}[0-9]{2,}[A-Z0-9]*(?![\w])", re.IGNORECASE)
_ROLE_ID = re.compile(r"^(?:[0-9]{3,}|[A-Z]{2,12}[0-9]{3,})$", re.IGNORECASE)
_ROLE_FIELDS = {"DESCR_UT_GESTORA", "DESCR_SERVEI_SOLICITANT", "DESCR_UT_SOLICITANT"}
_CSV_ENCODING = "utf-8-sig"


class IngestionError(ValueError):
    """Entrada, almacén o transición no válidos, con mensaje accionable."""


def normalize(value: object) -> str:
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).casefold().split())


def clinical_label(column: str, raw: object) -> str:
    """Etiqueta analítica normalizada sin códigos SAP (sin tocar el original)."""
    value = normalize(raw)
    if column in _ROLE_FIELDS and _ROLE_ID.fullmatch(value):
        return ""
    if _SAP_TOKEN.search(value):
        value = _SAP_TOKEN.sub("", value).strip(" \t:-–—/|,;()[]")
    elif column == "DESCR_PRESTACIO" and re.fullmatch(r"[0-9]{4,}", value):
        return ""
    return " ".join(value.split())


def row_key(row: Mapping[str, Any], key_fields: Sequence[str]) -> str | None:
    """Clave estable de la combinación; ``None`` si la prestación (primer campo) está vacía."""
    parts = [clinical_label(f, row.get(f)) for f in key_fields]
    return json.dumps(parts, ensure_ascii=False) if parts and parts[0] else None


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def derive_rules(
    marked: Iterable[tuple[Mapping[str, Any], str]],
    key_fields: Sequence[str] = DEFAULT_KEY_FIELDS,
) -> dict[str, dict[str, Any]]:
    """Regla por combinación a partir de filas marcadas ``(fila, estado_de_color)``.

    Unanimidad verde -> keep; unanimidad roja -> exclude; todo lo demás (mezcla verde/rojo,
    amarillos, sin color, color desconocido) -> review con la causa. Las filas sin prestación
    identificable no generan regla.
    """
    votes: dict[str, Counter[str]] = defaultdict(Counter)
    for row, state in marked:
        key = row_key(row, key_fields)
        if key is not None:
            votes[key][COLOR_DECISIONS.get(state, REVIEW)] += 1
    rules: dict[str, dict[str, Any]] = {}
    for key, counts in votes.items():
        if set(counts) == {KEEP}:
            decision, reason = KEEP, "unanimous_green"
        elif set(counts) == {EXCLUDE} and _chemotherapy(json.loads(key)[0]):
            decision, reason = REVIEW, "chemotherapy_red"
        elif set(counts) == {EXCLUDE}:
            decision, reason = EXCLUDE, "unanimous_red"
        elif KEEP in counts and EXCLUDE in counts:
            decision, reason = REVIEW, "conflict_green_red"
        else:
            decision, reason = REVIEW, "unconfirmed"
        rules[key] = {"decision": decision, "reason": reason, "votes": dict(sorted(counts.items()))}
    return rules


def _chemotherapy(label: str) -> bool:
    return bool(re.search(r"quimioter|chemo\s*therap", label))


def classify_row(
    row: Mapping[str, Any], rules: Mapping[str, Mapping[str, Any]], key_fields: Sequence[str]
) -> tuple[str, str, str | None]:
    """``(decisión, motivo, clave)``. Sin regla -> review/unknown_combination."""
    key = row_key(row, key_fields)
    if key is None:
        return REVIEW, "missing_key", None
    rule = rules.get(key)
    if rule is None:
        return REVIEW, "unknown_combination", key
    if (
        rule["decision"] == EXCLUDE
        and rule["reason"] != "manual_review"
        and _chemotherapy(json.loads(key)[0])
    ):
        return REVIEW, "chemotherapy_red", key
    return str(rule["decision"]), str(rule["reason"]), key


@dataclass
class ImportRecord:
    import_id: str
    sha256: str
    name: str
    rule_version: int | None
    status: str  # staged | confirmed
    counts: dict[str, int]
    reasons: dict[str, int]
    created_utc: str
    confirmed_utc: str | None = None
    mode: str = "replace"
    base_import_id: str | None = None
    preview: dict[str, Any] | None = None
    preview_token: str | None = None
    view_dir: str | None = None


class RuleStore:
    """JSON append-only de versiones de reglas y registro de importaciones (fuera de Git)."""

    def __init__(self, location: str | Path):
        path = Path(location)
        if not path.is_absolute() or path.is_symlink() or path.suffix.lower() != ".json":
            raise IngestionError("El almacén debe ser un .json con ruta absoluta y sin enlaces.")
        path = path.resolve()
        if any((p / ".git").exists() for p in path.parents) or not path.parent.is_dir():
            raise IngestionError("El almacén debe estar en una carpeta existente fuera de Git.")
        self.path = path

    def _read(self) -> dict[str, Any]:
        try:
            if not stat.S_ISREG(self.path.lstat().st_mode):
                raise IngestionError("Almacén no válido.")
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {"schema": 1, "rule_versions": [], "imports": {}}
        if data.get("schema") != 1:
            raise IngestionError("Versión de almacén desconocida.")
        return data

    @contextmanager
    def _lock(self) -> Iterator[None]:
        lock = self.path.with_suffix(".json.lock")
        fd = os.open(lock, os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0), 0o600)
        try:
            if os.name == "nt":
                import msvcrt

                # Lock byte zero, including when the stable lock file is empty.
                # LK_LOCK retries contention and raises if it cannot acquire the lock.
                msvcrt.locking(fd, msvcrt.LK_LOCK, 1)
            else:
                import fcntl

                fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            os.close(fd)

    @contextmanager
    def _update(self) -> Iterator[dict[str, Any]]:
        with self._lock():
            data = self._read()
            yield data
            tmp_path = None
            try:
                with NamedTemporaryFile(
                    "w", encoding="utf-8", dir=self.path.parent, delete=False, suffix=".tmp"
                ) as tmp:
                    tmp_path = Path(tmp.name)
                    json.dump(data, tmp, ensure_ascii=False, indent=1, sort_keys=True)
                os.chmod(tmp_path, 0o600)
                os.replace(tmp_path, self.path)
            finally:
                if tmp_path is not None:
                    tmp_path.unlink(missing_ok=True)

    def latest(self) -> dict[str, Any] | None:
        versions = self._read()["rule_versions"]
        return versions[-1] if versions else None

    def versions(self) -> list[dict[str, Any]]:
        return self._read()["rule_versions"]

    def add_version(
        self,
        rules: Mapping[str, Mapping[str, Any]],
        *,
        key_fields: Sequence[str] = DEFAULT_KEY_FIELDS,
        source_sha256: str,
        source_name: str,
        note: str = "",
        draft: tuple[str, int] | None = None,
    ) -> tuple[dict[str, Any], bool]:
        """Hereda las reglas anteriores y conserva las decisiones manuales.

        Devuelve ``(versión, creada)``. Un resultado idéntico no crea versión.
        Cambiar las claves de clasificación exige un almacén nuevo.
        """
        fields = list(key_fields)
        submitted = {key: dict(rule) for key, rule in rules.items()}
        fingerprint = sha256_bytes(
            json.dumps(
                [source_sha256, fields, submitted, draft],
                sort_keys=True,
                ensure_ascii=False,
            ).encode()
        )
        with self._update() as data:
            versions = data["rule_versions"]
            latest = versions[-1] if versions else None
            if latest and latest["key_fields"] != fields:
                raise IngestionError("Las claves de clasificación difieren de la versión previa.")
            inputs = data.setdefault("rule_inputs", {})
            if fingerprint in inputs:
                return versions[inputs[fingerprint] - 1], False
            drafts = data.setdefault("rule_drafts", {})
            baseline = {}
            if draft:
                draft_id, revision = draft
                accepted = drafts.get(draft_id)
                if accepted:
                    if revision <= accepted["revision"]:
                        return versions[accepted["version"] - 1], False
                    baseline = accepted["rules"]
            if not baseline:
                legacy = next(
                    (
                        old
                        for old in reversed(versions)
                        if old["source_sha256"] == source_sha256 and "input_fingerprint" not in old
                    ),
                    None,
                )
                if legacy:
                    baseline = legacy["rules"]

            merged = dict(latest["rules"]) if latest else {}
            updates = {}
            for key, rule in submitted.items():
                if baseline.get(key) == rule:
                    continue
                old = merged.get(key, {})
                if rule["reason"] != "manual_review":
                    if old.get("reason") == "manual_review":
                        continue
                    if old and old["decision"] != rule["decision"]:
                        rule = {**rule, "decision": REVIEW, "reason": "conflict_rule_history"}
                updates[key] = dict(rule)
            changed = sorted(k for k, r in updates.items() if merged.get(k) != r)
            merged.update(updates)
            version = latest
            created = version is None or bool(changed)
            if version is None or changed:
                version = {
                    "version": len(versions) + 1,
                    "created_utc": datetime.now(UTC).isoformat(timespec="seconds"),
                    "source_sha256": source_sha256,
                    "source_name": source_name,
                    "input_fingerprint": fingerprint,
                    "note": note,
                    "key_fields": fields,
                    "changed_rules": len(changed),
                    "rules": merged,
                }
                versions.append(version)
            inputs[fingerprint] = version["version"]
            if draft:
                drafts[draft_id] = {
                    "revision": revision,
                    "version": version["version"],
                    "rules": submitted,
                }
            return version, created

    def list_imports(self) -> list[ImportRecord]:
        imports = self._read()["imports"].values()
        return [ImportRecord(**raw) for raw in sorted(imports, key=lambda r: r["created_utc"])]

    def get_import(self, import_id: str) -> ImportRecord | None:
        raw = self._read()["imports"].get(import_id)
        return ImportRecord(**raw) if raw else None


def read_rows(
    path: Path, key_fields: Sequence[str], *, strict: bool = False
) -> Iterator[tuple[int, dict[str, str]]]:
    """La carga interactiva exige CSV estricto. La importación legacy admite reparaciones."""
    if not strict:
        yield from read_delimited(path, encoding=_CSV_ENCODING, required=key_fields)
        return
    with path.open(newline="", encoding=_CSV_ENCODING) as handle:
        reader = csv.reader(handle, delimiter=";", strict=True)
        names = csv_columns(reader)
        missing = [name for name in key_fields if name not in names]
        if missing:
            raise IngestionError(f"En el CSV faltan columnas: {', '.join(missing)}.")
        number = 0
        for values in reader:
            if not values:
                continue
            number += 1
            if len(values) != len(names):
                raise IngestionError(f"El registro CSV {number} tiene un ancho incorrecto.")
            yield number, dict(zip(names, values, strict=True))


def csv_columns(reader: Iterator[list[str]]) -> list[str]:
    names = [name.strip() for name in next(reader, [])]
    if not names or "" in names or len(names) != len(set(names)):
        raise IngestionError("Cabecera CSV vacía o con columnas repetidas.")
    return names


def _classify_file(
    path: Path, version: Mapping[str, Any] | None, key_fields: Sequence[str]
) -> tuple[Counter[str], Counter[str]]:
    rules = version["rules"] if version else {}
    counts: Counter[str] = Counter()
    reasons: Counter[str] = Counter()
    for _, row in read_rows(path, key_fields):
        decision, reason, _ = classify_row(row, rules, key_fields)
        counts[decision] += 1
        reasons[reason] += 1
    return counts, reasons


def import_csv(
    store: RuleStore, csv_path: str | Path, *, name: str | None = None
) -> tuple[ImportRecord, bool]:
    """Clasifica un CSV con la última versión de reglas. Devuelve ``(registro, nuevo)``.

    El mismo fichero (sha256) no se vuelve a cargar: devuelve el registro existente.
    """
    path = Path(csv_path).resolve()
    if not path.is_file():
        raise IngestionError("El CSV no existe.")
    sha = sha256_file(path)
    import_id = sha[:16]
    version = store.latest()
    key_fields = version["key_fields"] if version else list(DEFAULT_KEY_FIELDS)
    counts, reasons = _classify_file(path, version, key_fields)
    if sha256_file(path) != sha:
        raise IngestionError("El fichero cambió durante la importación.")
    with store._update() as data:
        existing = data["imports"].get(import_id)
        if existing:
            return ImportRecord(**existing), False
        record = ImportRecord(
            import_id=import_id,
            sha256=sha,
            name=(name or path.name)[:120],
            rule_version=version["version"] if version else None,
            status="staged",
            counts=dict(counts),
            reasons=dict(reasons),
            created_utc=datetime.now(UTC).isoformat(timespec="seconds"),
        )
        data["imports"][import_id] = asdict(record)
        return record, True


def restage_import(store: RuleStore, import_id: str, csv_path: str | Path) -> ImportRecord:
    """Reaplica la última versión de reglas a una importación aún no confirmada."""
    path = Path(csv_path).resolve()
    version = store.latest()
    key_fields = version["key_fields"] if version else list(DEFAULT_KEY_FIELDS)
    with store._update() as data:
        raw = data["imports"].get(import_id)
        if raw is None:
            raise IngestionError("Importación desconocida.")
        if raw["status"] != "staged":
            raise IngestionError("Una importación confirmada es inmutable.")
        if sha256_file(path) != raw["sha256"]:
            raise IngestionError("El CSV no corresponde a la importación (sha256 distinto).")
        counts, reasons = _classify_file(path, version, key_fields)
        raw.update(
            rule_version=version["version"] if version else None,
            counts=dict(counts),
            reasons=dict(reasons),
        )
        return ImportRecord(**raw)


def confirm_import(store: RuleStore, import_id: str) -> ImportRecord:
    """staged -> confirmed. Idempotente; exige las reglas más recientes (si no, restage)."""
    with store._update() as data:
        raw = data["imports"].get(import_id)
        if raw is None:
            raise IngestionError("Importación desconocida.")
        if raw["status"] == "confirmed":
            return ImportRecord(**raw)
        versions = data["rule_versions"]
        latest = versions[-1]["version"] if versions else None
        if raw["rule_version"] != latest:
            raise IngestionError("Reglas desactualizadas: reaplica con restage_import primero.")
        raw["status"] = "confirmed"
        raw["confirmed_utc"] = datetime.now(UTC).isoformat(timespec="seconds")
        return ImportRecord(**raw)


def write_views(
    store: RuleStore,
    import_id: str,
    csv_path: str | Path,
    out_dir: str | Path,
    *,
    selected: set[int] | None = None,
    previous_rows: Iterable[dict[str, str]] = (),
    provenance: bool = False,
) -> dict[str, int]:
    """Escribe vistas nuevas (conservadas, excluidas, pendientes) con columnas ``QC_*``.

    Nunca sobrescribe ni modifica el original: la carpeta debe ser nueva y fuera de Git.
    """
    path, out = Path(csv_path).resolve(), Path(out_dir).resolve()
    record = store.get_import(import_id)
    if record is None:
        raise IngestionError("Importación desconocida.")
    if out.exists() or not out.parent.is_dir():
        raise IngestionError("La carpeta de salida debe ser nueva y su padre existir.")
    if any((p / ".git").exists() for p in (out, *out.parents)):
        raise IngestionError("Las vistas con datos deben escribirse fuera de Git.")
    if sha256_file(path) != record.sha256:
        raise IngestionError("El CSV no corresponde a la importación (sha256 distinto).")
    version = next((v for v in store.versions() if v["version"] == record.rule_version), None)
    rules = version["rules"] if version else {}
    key_fields = version["key_fields"] if version else list(DEFAULT_KEY_FIELDS)
    with path.open(newline="", encoding=_CSV_ENCODING) as handle:
        fieldnames = [
            name.strip() for name in csv.DictReader(handle, delimiter=";").fieldnames or []
        ]
    fieldnames = list(dict.fromkeys([*fieldnames, *QC_COLUMNS]))
    if provenance:
        fieldnames.append(SOURCE_COLUMN)
    out.mkdir()
    complete = out / "prestaciones_clasificadas.csv"
    names = {
        KEEP: "prestaciones_conservadas.csv",
        EXCLUDE: "prestaciones_excluidas.csv",
        REVIEW: "prestaciones_pendientes.csv",
    }
    files = {d: (out / n).open("w", newline="", encoding=_CSV_ENCODING) for d, n in names.items()}
    all_handle = complete.open("w", newline="", encoding=_CSV_ENCODING)
    all_writer = csv.DictWriter(all_handle, fieldnames, delimiter=";", extrasaction="ignore")
    all_writer.writeheader()
    counts = {KEEP: 0, EXCLUDE: 0, REVIEW: 0}
    try:
        writers = {}
        for decision, handle in files.items():
            writers[decision] = csv.DictWriter(
                handle, fieldnames, delimiter=";", extrasaction="ignore"
            )
            writers[decision].writeheader()
        for row in previous_rows:
            decision = row["QC_DECISION"]
            writers[decision].writerow(row)
            all_writer.writerow(row)
            counts[decision] += 1
        required_keys = key_fields if not provenance else ()
        for number, row in read_rows(path, required_keys, strict=provenance):
            if selected is not None and number not in selected:
                continue
            decision, reason, key = classify_row(row, rules, key_fields)
            digest = hashlib.sha256((key or "").encode()).hexdigest()[:10]
            out_row = {
                **row,
                "QC_SOURCE_RECORD": number,
                "QC_DECISION": decision,
                "QC_RULE_ID": f"rv{record.rule_version}:{digest}",
                "QC_REASON": reason,
                "QC_SERVICE_USABLE": _USABLE[decision],
            }
            if provenance:
                out_row[SOURCE_COLUMN] = record.sha256
            writers[decision].writerow(out_row)
            all_writer.writerow(out_row)
            counts[decision] += 1
    finally:
        all_handle.close()
        for handle in files.values():
            handle.close()
    if sha256_file(path) != record.sha256:
        raise IngestionError("El original cambió durante la escritura de vistas.")
    return counts
