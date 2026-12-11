from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import data_rows, db, plugins
from ..schemas import FlowIn, FlowPatch

router = APIRouter(tags=["flows"])


def _flow(fid: str) -> dict:
    row = db.connect().execute("SELECT * FROM flows WHERE id=?", (fid,)).fetchone()
    if not row:
        raise HTTPException(404, "flow not found")
    return db.row_to_dict(row)


@router.get("/flows")
def list_flows():
    rows = db.connect().execute("SELECT * FROM flows ORDER BY updated DESC").fetchall()
    return [db.row_to_dict(r) for r in rows]


@router.get("/flows/{fid}")
def get_flow(fid: str):
    return _flow(fid)


@router.post("/flows")
def create_flow(body: FlowIn):
    fid = db.new_id()
    t = db.now()
    with db.tx() as c:
        c.execute("INSERT INTO flows(id,name,start_url,description,steps,compiled,data,created,updated) VALUES(?,?,?,?,?,?,?,?,?)",
                  (fid, body.name, body.start_url, body.description, db.dumps(body.steps),
                   db.dumps(body.compiled) if body.compiled else None,
                   db.dumps(body.data.model_dump()) if body.data else None, t, t))
    return _flow(fid)


@router.patch("/flows/{fid}")
def patch_flow(fid: str, body: FlowPatch):
    _flow(fid)
    f = body.model_dump(exclude_unset=True)
    for k in ("steps", "compiled", "data"):
        if k in f and f[k] is not None:
            f[k] = db.dumps(f[k])
    f["updated"] = db.now()
    with db.tx() as c:
        c.execute(f"UPDATE flows SET {', '.join(f'{k}=?' for k in f)} WHERE id=?", (*f.values(), fid))
    return _flow(fid)


@router.delete("/flows/{fid}")
def delete_flow(fid: str):
    with db.tx() as c:
        c.execute("DELETE FROM flows WHERE id=?", (fid,))
    return {"ok": True}


@router.get("/flows/{fid}/data-rows")
def flow_data_rows(fid: str, limit: int | None = None, rows: str | None = None):
    """The rows this flow will loop over: main data + joined files, filtered."""
    flow = _flow(fid)
    if not flow.get("data"):
        return {"columns": [], "rows": [], "total": 0}
    try:
        only = [int(x) for x in rows.split(",") if x.strip().isdigit()] if rows else None
        columns, picked, total = data_rows.resolve(flow["data"], only)
    except LookupError as e:
        raise HTTPException(404, str(e))
    return {"columns": columns, "rows": picked[:limit] if limit else picked, "total": total}



def _maybe_flow(fid: str):
    row = db.connect().execute("SELECT * FROM flows WHERE id=?", (fid,)).fetchone()
    return db.row_to_dict(row)


def _maybe_dataset(did: str):
    try:
        return data_rows.get_dataset(did)
    except LookupError:
        return None


@router.get("/flows/{fid}/plugin")
def export_plugin(fid: str):
    """The flow and every flow it uses as a step, as one plugin file (no passwords, no data files)."""
    try:
        return plugins.export_bundle(fid, _maybe_flow, _maybe_dataset)
    except LookupError as e:
        raise HTTPException(404, str(e))


class PluginIn(BaseModel):
    bundle: dict


@router.post("/plugins/import")
def import_plugin(body: PluginIn):
    def create(f: dict) -> str:
        return create_flow(FlowIn(**f))["id"]
    try:
        return plugins.import_bundle(body.bundle, create)
    except ValueError as e:
        raise HTTPException(400, str(e))
