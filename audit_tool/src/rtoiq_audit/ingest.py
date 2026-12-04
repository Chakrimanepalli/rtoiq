"""Read merchant CSV files and map columns to the canonical schema. Originals are never modified."""
from __future__ import annotations

import csv
import io
import os
from dataclasses import dataclass, field

import yaml

from .schema import ALIASES, FIELDS, is_pii_header, norm_header


class FileRejected(Exception):
    """The whole file cannot be used (empty, no header, personal data present)."""

    def __init__(self, code: str, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message


@dataclass
class Mapping:
    columns: dict = field(default_factory=dict)          # original header -> canonical field
    ignored_columns: list = field(default_factory=list)
    date_format: str = "dd/mm/yyyy"
    status_map: dict = field(default_factory=dict)
    payment_map: dict = field(default_factory=dict)
    courier_map: dict = field(default_factory=dict)
    merchant_id: str = ""


def load_mapping(path: str | None) -> Mapping | None:
    if not path:
        return None
    with open(path, encoding="utf-8") as f:
        raw = yaml.safe_load(f) or {}
    m = Mapping(
        columns=dict(raw.get("columns") or {}),
        ignored_columns=list(raw.get("ignored_columns") or []),
        date_format=str(raw.get("date_format") or "dd/mm/yyyy"),
        status_map={str(k).strip().lower(): str(v).strip().upper() for k, v in (raw.get("status_map") or {}).items()},
        payment_map={str(k).strip().lower(): str(v).strip().upper() for k, v in (raw.get("payment_map") or {}).items()},
        courier_map={str(k).strip().lower(): str(v).strip() for k, v in (raw.get("courier_map") or {}).items()},
        merchant_id=str(raw.get("merchant_id") or ""),
    )
    bad = [v for v in m.columns.values() if v not in FIELDS]
    if bad:
        raise ValueError(f"mapping.yaml maps to unknown canonical fields: {bad}")
    return m


def _decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("latin-1", errors="replace")


def read_csv_file(path: str) -> tuple[list[str], list[list[str]]]:
    """Return (header, rows) as raw strings. Raises FileRejected for unusable files."""
    with open(path, "rb") as f:
        text = _decode(f.read())
    if not text.strip():
        raise FileRejected("E_EMPTY_FILE", f"{os.path.basename(path)} is empty")
    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
    except csv.Error:
        dialect = csv.excel
    rows = [r for r in csv.reader(io.StringIO(text), dialect) if any(c.strip() for c in r)]
    if not rows:
        raise FileRejected("E_EMPTY_FILE", f"{os.path.basename(path)} has no rows")
    header = [h.strip() for h in rows[0]]
    if not any(header) or len(rows) < 2:
        code = "E_NO_HEADER" if not any(header) else "E_EMPTY_FILE"
        raise FileRejected(code, f"{os.path.basename(path)} has no header or no data rows")
    return header, rows[1:]


def resolve_columns(header: list[str], mapping: Mapping | None) -> tuple[dict, list[str]]:
    """Return ({index: canonical_field}, unmapped_headers). Raises FileRejected on PII or no usable columns."""
    pii = [h for h in header if is_pii_header(h)]
    if pii:
        raise FileRejected(
            "E_PII_COLUMN",
            "file contains personal-data columns " + ", ".join(repr(p) for p in pii)
            + ". Delete the file and ask the merchant for an export without them.",
        )
    index_map: dict[int, str] = {}
    unmapped: list[str] = []
    ignored = set(mapping.ignored_columns) if mapping else set()
    for i, h in enumerate(header):
        target = None
        if mapping and h in mapping.columns:
            target = mapping.columns[h]
        elif h in ignored:
            continue
        else:
            n = norm_header(h)
            if n in FIELDS:
                target = n
            elif n in ALIASES and not (mapping and mapping.columns):
                target = ALIASES[n]
        if target is None:
            unmapped.append(h)
        elif target in index_map.values():
            unmapped.append(f"{h} (duplicate target {target})")
        else:
            index_map[i] = target
    if not index_map:
        raise FileRejected("E_NO_HEADER", "no column could be mapped to the canonical schema")
    return index_map, unmapped


def load_records(paths: list[str], mapping: Mapping | None):
    """Yield canonical raw records (strings) plus file-level metadata."""
    records, files = [], []
    for path in paths:
        header, rows = read_csv_file(path)
        index_map, unmapped = resolve_columns(header, mapping)
        name = os.path.basename(path)
        for n, row in enumerate(rows, start=2):
            rec = {f: "" for f in FIELDS}
            for i, fld in index_map.items():
                rec[fld] = row[i].strip() if i < len(row) else ""
            rec["_source_file"] = name
            rec["_source_row"] = n
            rec["_raw_key"] = "\x1f".join(c.strip() for c in row)
            records.append(rec)
        files.append({"file": name, "rows": len(rows), "mapped_columns": sorted(index_map.values()),
                      "unmapped_columns": unmapped})
    return records, files


def list_input_files(path: str) -> list[str]:
    if os.path.isfile(path):
        return [path]
    return sorted(os.path.join(path, f) for f in os.listdir(path) if f.lower().endswith(".csv"))
