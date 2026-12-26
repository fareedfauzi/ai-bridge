"""Best-effort masking of common credentials.

This is a safety net, not data-loss prevention: unusual or unlabelled secrets
pass through. The user's preview is the final control.
"""

from __future__ import annotations

import re
from collections import Counter

_MARK = re.compile(r"\[REDACTED:([a-z-]+)\]")

_SECRET_NAME = (
    r"(?:[A-Za-z0-9]+[_-])*"
    r"(?:api[_-]?key|access[_-]?key|account[_-]?key|private[_-]?key|secret[_-]?key|"
    r"client[_-]?secret|auth[_-]?token|access[_-]?token|refresh[_-]?token|"
    r"secret|token|password|passwd|passphrase|pwd|credentials?)"
    r"(?:[_-](?:id|key|value|prod|dev|test))?"
)

_SIMPLE = [
    ("private-key", re.compile(
        r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----"
        r"(?:[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|[\s\S]*)"), ""),
    ("auth-header", re.compile(
        r"(?i)(\b(?:proxy-)?authorization[\"']?\s*[:=]\s*+[\"']?+)(?!\[REDACTED)[^\r\n\"']{6,}"), r"\1"),
    ("cookie", re.compile(r"(?i)(\b(?:set-)?cookie[\"']?\s*:\s*[\"']?)(?=[^\r\n\"']*=)[^\r\n\"']+"), r"\1"),
    ("bearer", re.compile(r"(?i)(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*[0-9._-])[A-Za-z0-9._~+/=-]{12,}"), r"\1"),
    ("url-credential", re.compile(r"(\b[A-Za-z][A-Za-z0-9+.-]*://)[^\s/:@\"'<>]*:[^\s/@\"'<>]+(?=@)"), r"\1"),
    ("api-token", re.compile(
        r"\b(?:sk-[A-Za-z0-9_-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|"
        r"github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|"
        r"AIza[A-Za-z0-9_-]{30,}|xox[abeprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{30,}|"
        r"hf_[A-Za-z0-9]{20,}|pypi-[A-Za-z0-9_-]{30,}|ya29\.[A-Za-z0-9_-]{20,}|"
        r"SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})"), ""),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*"), ""),
    ("cli-secret", re.compile(
        r"(?i)(--(?:api-key|token|password|secret|access-key|client-secret)[ =])"
        r"(?![\[<$-])(\"[^\"\r\n]+\"|'[^'\r\n]+'|[^\s\"']{4,})"), r"\1"),
]

_ASSIGNMENT = re.compile(
    r"(?i)(?<![A-Za-z0-9])(?P<head>" + _SECRET_NAME + r"\\?[\"']?(?P<op>\s*[:=]\s*))"
    r"(?:(?P<q>\\?[\"'])(?P<quoted>[^\"'\r\n]{4,}?)(?P=q)|(?P<bare>[^\s\"'`,;()<>{}\[\]\\]{6,}+)(?!\())"
)
_NOT_A_SECRET = re.compile(
    r"(?i)^(?:none|null|true|false|string|optional\b.*|undefined|required|\d{1,6}|[$%<].*|"
    r"\[redacted.*|os\.(?:environ|getenv).*|process\.env.*|x{4,}|\*{3,}|your[_-].*|example.*|changeme)$"
)
_CODE_REFERENCE = re.compile(r"^[A-Za-z_]\w*(?:\.\w+)+$")


def _assignment(match: re.Match) -> str:
    value = match["quoted"] or match["bare"]
    if _NOT_A_SECRET.match(value):
        return match[0]
    # "token = response.token" is code; "TOKEN=abc.def" is a value.
    if match["bare"] and match["op"].startswith(" ") and _CODE_REFERENCE.match(value):
        return match[0]
    quote = match["q"] or ""
    return f"{match['head']}{quote}[REDACTED:assignment]{quote}"


def redact(text: str) -> str:
    for label, pattern, keep in _SIMPLE:
        text = pattern.sub(f"{keep}[REDACTED:{label}]", text)
    return _ASSIGNMENT.sub(_assignment, text)


def count_redactions(text: str) -> dict[str, int]:
    """Count the masks present in a finished document."""
    return dict(Counter(_MARK.findall(text)))
