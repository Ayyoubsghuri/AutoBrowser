from __future__ import annotations

import json
from typing import Any

from . import db

DEFAULTS: dict[str, Any] = {"human_speed": 1.0, "stealth": True, "default_engine": "chromium"}

# keys left by older versions (AI providers, private mode): removed on startup
_OBSOLETE = ("anthropic_api_key_enc", "openai_api_key_enc", "nvidia_api_key_enc", "model", "openai_model",
             "nvidia_model", "openai_base_url", "provider", "privacy_mode")


def _get(key: str) -> Any:
    row = db.connect().execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return json.loads(row["value"]) if row else DEFAULTS.get(key)


def _set(key: str, value: Any) -> None:
    with db.tx() as c:
        c.execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, json.dumps(value)))


def forget_obsolete() -> None:
    with db.tx() as c:
        c.executemany("DELETE FROM settings WHERE key=?", [(k,) for k in _OBSOLETE])


def public() -> dict[str, Any]:
    return {k: _get(k) for k in DEFAULTS}


def update(**kw: Any) -> dict[str, Any]:
    for key in DEFAULTS:
        if kw.get(key) is not None:
            _set(key, kw[key])
    return public()
