from __future__ import annotations

from fastapi import APIRouter

from .. import settings_store
from ..schemas import SettingsIn

router = APIRouter(tags=["settings"])


@router.get("/settings")
def get_settings():
    return settings_store.public()


@router.put("/settings")
def put_settings(body: SettingsIn):
    return settings_store.update(**body.model_dump(exclude_none=True))
