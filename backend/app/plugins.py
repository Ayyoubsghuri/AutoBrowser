"""Flows as plugin files (.abflow): a flow plus every flow it uses as a step.

Exported without anything private: no recorded-password references, no local data files.
What the plugin needs to run (data columns, a saved login) is listed so the person importing
it knows what to set up.
"""
from __future__ import annotations

import copy
import re
import time
from typing import Any, Callable

FORMAT = "autobrowser-plugin"
VERSION = 1
_ROW = re.compile(r"\{\{\s*row\.([^}|]+?)\s*(?:\|[^}]*)?\}\}")


def _walk(steps: list[dict[str, Any]]):
    for s in steps or []:
        yield s
        yield from _walk(s.get("steps") or [])


def _clean_steps(steps: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = copy.deepcopy(steps or [])
    for s in _walk(out):
        s.pop("secret_ref", None)       # recorded passwords stay on this computer
        s.pop("use_recorded", None)
        if s.get("secret") and s.get("value") and "{{" not in str(s["value"]):
            s["value"] = "{{account.password}}"
    return out


def requirements(flows: list[dict[str, Any]]) -> dict[str, Any]:
    cols: list[str] = []
    login = False
    for f in flows:
        for c in (f.get("data_template") or {}).get("columns", []):
            if c not in cols and not c.startswith("_"):
                cols.append(c)
        for s in _walk(f.get("steps") or []):
            text = " ".join(str(s.get(k) or "") for k in ("value", "url", "text"))
            for m in _ROW.finditer(text):
                if m.group(1).strip() not in cols:
                    cols.append(m.group(1).strip())
            if s.get("type") == "login" or "{{account." in text:
                login = True
    return {"columns": cols, "login": login}


def export_bundle(main_id: str, get_flow: Callable[[str], dict | None], get_dataset: Callable[[str], dict | None]) -> dict[str, Any]:
    main = get_flow(main_id)
    if not main:
        raise LookupError("flow not found")
    order: list[str] = []
    seen: set[str] = set()
    missing: list[str] = []

    def visit(fid: str) -> None:
        if fid in seen:
            return
        seen.add(fid)
        f = get_flow(fid)
        if not f:
            missing.append(fid)
            return
        for s in _walk(f.get("steps") or []):
            if s.get("type") == "flow" and s.get("value"):
                visit(s["value"])
        order.append(fid)  # used flows first

    visit(main_id)
    flows = []
    for fid in order:
        f = get_flow(fid)
        tmpl = None
        if f.get("data"):
            d = f["data"]
            ds = get_dataset(d.get("dataset_id")) if d.get("dataset_id") else None
            tmpl = {k: d.get(k) for k in ("start_step_id", "filter", "first_row", "max_rows", "stop_on_error", "skip_done")}
            tmpl["columns"] = [c for c in (ds or {}).get("columns", []) if not c.startswith("_")]
        flows.append({"key": fid, "name": f["name"], "start_url": f.get("start_url"), "description": f.get("description"),
                      "steps": _clean_steps(f.get("steps") or []), "data_template": tmpl})
    return {
        "format": FORMAT, "version": VERSION, "name": main["name"], "exported_at": int(time.time()),
        "main": main_id, "flows": flows, "requires": requirements(flows), "missing": missing,
    }


def import_bundle(bundle: dict[str, Any], create_flow: Callable[[dict[str, Any]], str]) -> dict[str, Any]:
    if not isinstance(bundle, dict) or bundle.get("format") != FORMAT:
        raise ValueError("not an AutoBrowser plugin file")
    if int(bundle.get("version", 0)) > VERSION:
        raise ValueError("this plugin was made by a newer AutoBrowser; update the app first")
    flows = bundle.get("flows") or []
    if not flows:
        raise ValueError("the plugin has no flows")
    new_ids: dict[str, str] = {}
    for f in flows:  # stored with used flows first
        steps = _clean_steps(f.get("steps") or [])
        for s in _walk(steps):
            if s.get("type") == "flow" and s.get("value") in new_ids:
                s["value"] = new_ids[s["value"]]
        new_ids[f["key"]] = create_flow({"name": f.get("name") or "Imported flow", "start_url": f.get("start_url"),
                                          "description": f.get("description"), "steps": steps})
    main = bundle.get("main")
    return {"main_id": new_ids.get(main, list(new_ids.values())[-1]), "created": len(new_ids),
            "info": {"name": bundle.get("name") or flows[-1].get("name"), "flows": len(flows),
                     "requires": requirements(flows)}}
