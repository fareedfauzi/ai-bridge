"""Read-only file access shared by the source modules."""

from __future__ import annotations

import json
import sqlite3
import time
from pathlib import Path

from .models import BridgeError


def read_rows(
    db: Path, table: str, required: tuple[str, ...], optional: tuple[str, ...] = (),
    where: str = "", values: tuple = (), order: str = "",
) -> list[dict]:
    """Return the named columns of every matching row. Raises BridgeError with a readable reason.

    Unknown extra columns are ignored; a missing required one is an error.
    """
    for attempt in range(3):
        connection = None
        try:
            connection = sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
            connection.execute("PRAGMA query_only = ON")
            present = {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}
            missing = [name for name in required if name not in present]
            if missing:
                raise BridgeError(f"unsupported_format: missing column(s) {', '.join(missing)}")
            columns = [*required, *(name for name in optional if name in present)]
            query = f"SELECT {', '.join(columns)} FROM {table}"
            query += f" WHERE {where}" if where else ""
            query += f" ORDER BY {order}" if order else ""
            return [dict(zip(columns, row)) for row in connection.execute(query, values)]
        except sqlite3.OperationalError as error:
            if attempt == 2:
                raise BridgeError(f"temporarily_unavailable: {error}") from error
            time.sleep(0.2 * (attempt + 1))
        except sqlite3.DatabaseError as error:
            raise BridgeError(f"corrupt_store: {error}") from error
        finally:
            if connection:
                connection.close()
    raise AssertionError("unreachable")


def read_jsonl(path: Path) -> tuple[list[dict], int, bool]:
    """Return (records, unreadable line count, whether the last line was cut off)."""
    records: list[dict] = []
    bad, partial_tail = 0, False
    with path.open("rb") as handle:
        for line in handle:
            if not line.strip():
                continue
            try:
                record = json.loads(line.decode("utf-8", errors="replace"))
            except (ValueError, RecursionError):
                record = None
            if isinstance(record, dict):
                records.append(record)
            elif line.endswith(b"\n"):
                bad += 1
            else:
                partial_tail = True
    return records, bad, partial_tail
