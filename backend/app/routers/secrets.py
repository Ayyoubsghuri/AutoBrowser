"""Values typed while recording (e.g. a password), kept encrypted in the local vault.

Flows only hold an opaque reference (`secret_ref`), so the real value never appears in a
recording, a flow export, the UI or anything sent to the AI. The runner reads it back when
the account a flow runs as has no saved login of its own.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import db, vault

router = APIRouter(tags=["secrets"])


class SecretIn(BaseModel):
    value: str


@router.post("/secrets")
def store_secret(body: SecretIn):
    sid = "s_" + db.new_id()
    with db.tx() as c:
        c.execute("INSERT INTO secrets(id,value_enc,created) VALUES(?,?,?)", (sid, vault.encrypt(body.value) or "", db.now()))
    return {"id": sid}


@router.get("/secrets/{sid}")
def read_secret(sid: str):
    row = db.connect().execute("SELECT value_enc FROM secrets WHERE id=?", (sid,)).fetchone()
    if not row:
        raise HTTPException(404, "secret not found")
    return {"value": vault.decrypt(row["value_enc"]) or ""}


@router.delete("/secrets/{sid}")
def delete_secret(sid: str):
    with db.tx() as c:
        c.execute("DELETE FROM secrets WHERE id=?", (sid,))
    return {"ok": True}
