import json

import pyotp



def test_token_required(client):
    assert client.get("/flows", headers={"x-autobrowser-token": "nope"}).status_code == 401
    assert client.get("/health", headers={"x-autobrowser-token": ""}).status_code == 200


def test_profiles_and_secrets(client):
    p = client.post("/profiles", json={"name": "Shop account 1"}).json()
    assert p["partition"] == f"persist:ab_{p['id']}"
    secret = pyotp.random_base32()
    c = client.post("/credentials", json={"profile_id": p["id"], "site": "shop.example.com", "username": "me@x.com",
                                          "password": "hunter2", "totp_secret": secret}).json()
    assert c["has_password"] and c["has_totp"] and "password" not in c
    s = client.get(f"/profiles/{p['id']}/secrets", params={"site": "https://shop.example.com/login"}).json()
    assert s["username"] == "me@x.com" and s["password"] == "hunter2" and len(s["totp"]) == 6
    client.patch(f"/credentials/{c['id']}", json={"password": "new"})
    assert client.get(f"/profiles/{p['id']}/secrets").json()["password"] == "new"
    # passwords are encrypted at rest
    from app import db
    raw = db.connect().execute("SELECT password_enc FROM credentials").fetchone()[0]
    assert "new" not in raw


def test_flow_crud_and_runs_csv(client):
    f = client.post("/flows", json={"name": "Export orders", "start_url": "https://x.test",
                                    "steps": [{"id": "s1", "type": "click", "tip": ""}]}).json()
    f2 = client.patch(f"/flows/{f['id']}", json={"name": "Orders"}).json()
    assert f2["name"] == "Orders" and f2["steps"][0]["id"] == "s1"
    r = client.post("/runs", json={"flow_id": f["id"]}).json()
    client.patch(f"/runs/{r['id']}", json={"log": [{"msg": "hi"}], "output": [{"name": "orders", "data": [{"id": 1, "total": "9.99"}, {"id": 2, "total": "5"}]}], "status": "success", "finished": True})
    run = client.get(f"/runs/{r['id']}").json()
    assert run["status"] == "success" and run["finished"]
    csv = client.get(f"/runs/{r['id']}/output.csv").text.splitlines()
    assert csv[0] == "id,total" and len(csv) == 3


def test_profile_engine_and_default_engine(client):
    p = client.post("/profiles", json={"name": "FF account", "engine": "firefox"}).json()
    assert p["engine"] == "firefox"
    assert client.post("/profiles", json={"name": "Default"}).json()["engine"] == "chromium"
    assert client.patch(f"/profiles/{p['id']}", json={"engine": "chromium"}).json()["engine"] == "chromium"
    assert client.post("/profiles", json={"name": "x", "engine": "safari"}).status_code == 422
    assert client.get("/settings").json()["default_engine"] == "chromium"
    assert client.put("/settings", json={"default_engine": "firefox"}).json()["default_engine"] == "firefox"


def test_recorded_secret_is_encrypted_and_never_in_flows(client):
    from app import db
    sid = client.post("/secrets", json={"value": "Tr0ub4dor&3"}).json()["id"]
    raw = db.connect().execute("SELECT value_enc FROM secrets WHERE id=?", (sid,)).fetchone()[0]
    assert "Tr0ub4dor" not in raw                                   # encrypted at rest
    assert client.get(f"/secrets/{sid}").json()["value"] == "Tr0ub4dor&3"
    assert client.get("/secrets/s_nope").status_code == 404
    assert client.get(f"/secrets/{sid}", headers={"x-autobrowser-token": "bad"}).status_code == 401

    steps = [{"id": "p", "type": "type", "secret": True, "value": "{{account.password}}", "secret_ref": sid}]
    f = client.post("/flows", json={"name": "x", "steps": steps}).json()
    assert "Tr0ub4dor" not in json.dumps(f)
    client.delete(f"/secrets/{sid}")
    assert client.get(f"/secrets/{sid}").status_code == 404


def test_settings_are_local_only_and_old_ai_keys_are_wiped(client):
    from app import db, settings_store
    with db.tx() as c:
        c.execute("INSERT INTO settings(key,value) VALUES('anthropic_api_key_enc', '\"x\"')")
    settings_store.forget_obsolete()
    assert db.connect().execute("SELECT COUNT(*) FROM settings WHERE key='anthropic_api_key_enc'").fetchone()[0] == 0
    s = client.get("/settings").json()
    assert set(s) == {"human_speed", "stealth", "default_engine"}
    assert client.put("/settings", json={"human_speed": 1.5}).json()["human_speed"] == 1.5
    assert client.post("/flows/x/compile").status_code in (404, 405)   # no AI endpoints any more
    assert client.post("/ai/act", json={}).status_code == 404


def test_flow_plugin_export_import_with_subflows(client):
    login = client.post("/flows", json={"name": "Log in to portal", "start_url": "https://gov.example/login", "steps": [
        {"id": "u", "type": "type", "value": "{{account.username}}", "sample": "me@x.com"},
        {"id": "p", "type": "type", "value": "{{account.password}}", "secret": True, "secret_ref": "s_abc", "use_recorded": True}]}).json()
    helper = client.post("/flows", json={"name": "Open form", "steps": [{"id": "f", "type": "flow", "value": login["id"]}, {"id": "g", "type": "goto", "url": "https://gov.example/form"}]}).json()
    main = client.post("/flows", json={"name": "Submit cases", "steps": [
        {"id": "a", "type": "flow", "value": helper["id"]},
        {"id": "L", "type": "loop", "loop": {"over": "count", "count": 2}, "steps": [{"id": "b", "type": "flow", "value": login["id"]}]},
        {"id": "t", "type": "type", "value": "{{row.Case ID | pad:6}}"}]}).json()

    bundle = client.get(f"/flows/{main['id']}/plugin").json()
    assert bundle["format"] == "autobrowser-plugin" and [f["name"] for f in bundle["flows"]] == ["Log in to portal", "Open form", "Submit cases"]
    assert "s_abc" not in json.dumps(bundle) and "use_recorded" not in json.dumps(bundle)   # no recorded passwords
    assert bundle["requires"] == {"columns": ["Case ID"], "login": True}

    res = client.post("/plugins/import", json={"bundle": bundle}).json()
    assert res["created"] == 3 and res["info"]["requires"]["login"] is True
    new_main = client.get(f"/flows/{res['main_id']}").json()
    assert new_main["name"] == "Submit cases" and new_main["id"] != main["id"]
    new_helper = client.get(f"/flows/{new_main['steps'][0]['value']}").json()
    assert new_helper["name"] == "Open form" and new_helper["id"] != helper["id"]
    new_login_id = new_helper["steps"][0]["value"]
    assert new_login_id not in (login["id"],) and new_main["steps"][1]["steps"][0]["value"] == new_login_id  # nested reference re-linked
    assert client.post("/plugins/import", json={"bundle": {"format": "other"}}).status_code == 400
