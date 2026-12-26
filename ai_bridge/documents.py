"""Read the local documents a user chose for a handover. Only named files; never a folder, never a search."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from .models import BridgeError

MAX_FILES = 20
MAX_BYTES = 1_000_000
SUFFIXES = {
    ".md", ".markdown", ".txt", ".rst", ".adoc", ".log", ".json", ".yaml", ".yml", ".toml", ".csv", ".tsv", ".xml", ".diff", ".patch",
}
# Files that exist to hold credentials. Masking would leave little of use and might miss something.
_SECRET_FILE = re.compile(r"(?i)^\.?(?:auth|credentials?|secrets?|tokens?)(?:[._-][\w.-]*)?\.(?:json|ya?ml|toml|txt|xml|csv)$")


@dataclass
class Document:
    path: Path
    name: str  # as shown in the handover: relative to the workspace, or only the file name
    size: int
    text: str


def read_documents(paths: list[str], workspace: Path) -> list[Document]:
    found: dict[Path, Document] = {}
    for value in paths:
        given = Path(value)
        if not given.is_absolute() or value.startswith(("\\\\", "//")):
            raise BridgeError(f"A document must be a full path on this computer: {value}")
        try:
            path = given.resolve(strict=True)
            size = path.stat().st_size
        except OSError as error:
            raise BridgeError(f"Document not found: {value}") from error
        if not path.is_file():
            raise BridgeError(f"Not a file: {value}. Choose the documents one by one.")
        if path.suffix.lower() not in SUFFIXES:
            raise BridgeError(f"Unsupported document type: {path.name}. Supported: {', '.join(sorted(SUFFIXES))}.")
        if _SECRET_FILE.match(path.name):
            raise BridgeError(f"{path.name} looks like a file for credentials, so it cannot be included.")
        if size > MAX_BYTES:
            raise BridgeError(f"{path.name} is larger than 1 MB.")
        try:
            text = path.read_bytes().decode("utf-8-sig")
        except (OSError, UnicodeDecodeError) as error:
            raise BridgeError(f"{path.name} is not readable UTF-8 text.") from error
        if "\0" in text:
            raise BridgeError(f"{path.name} is not a text file.")
        try:
            name = path.relative_to(workspace.resolve()).as_posix()
        except ValueError:
            name = path.name
        found.setdefault(path, Document(path, name, size, text))
    if len(found) > MAX_FILES:
        raise BridgeError(f"Choose at most {MAX_FILES} documents.")
    return list(found.values())
