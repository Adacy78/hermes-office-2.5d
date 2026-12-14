"""Authentification du Bridge : identifiant + mot de passe, cookie de session, verrou anti-essais."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from hermes_office_bridge.auth import COOKIE, AuthManager, hash_password, verify_password
from hermes_office_bridge.server import create_app

ORIGIN = {"origin": "http://localhost:5173"}
PASSWORD = "un-mot-de-passe-long"


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    return tmp_path


@pytest.fixture
def client(home):
    app = create_app(simulate_only=True, demo_agents=False, hermes_url=None, extra_origins=[])
    return TestClient(app)


def configure(home):
    AuthManager(home).set_credentials("admin", PASSWORD)


def login(client, password=PASSWORD, user="admin"):
    return client.post("/auth/login", json={"user": user, "password": password})


def ws_headers(token: str | None) -> dict[str, str]:
    headers = dict(ORIGIN)
    if token:
        headers["cookie"] = f"{COOKIE}={token}"
    return headers


def test_hash_is_salted_and_verifies():
    a, b = hash_password(PASSWORD), hash_password(PASSWORD)
    assert a != b
    assert verify_password(PASSWORD, a)
    assert not verify_password("autre-mot-de-passe", a)
    assert not verify_password(PASSWORD, "n'importe quoi")


def test_password_is_not_stored_in_clear(home):
    configure(home)
    assert PASSWORD not in (home / "office" / "auth.json").read_text(encoding="utf-8")


def test_short_password_refused(home):
    with pytest.raises(ValueError):
        AuthManager(home).set_credentials("admin", "court")


def test_websocket_refused_without_account(client):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers=ORIGIN):
            pass


def test_login_opens_session_and_websocket(home, client):
    configure(home)
    r = login(client)
    assert r.status_code == 200
    token = r.cookies.get(COOKIE)
    assert token
    assert client.get("/auth/status").json() == {"configured": True, "authenticated": True}
    with client.websocket_connect("/ws", headers=ws_headers(token)) as ws:
        assert ws.receive_json()["t"] == "hello"


def test_wrong_password_refused(home, client):
    configure(home)
    assert login(client, "mauvais-mot-de-passe").status_code == 401
    assert client.get("/auth/status").json()["authenticated"] is False


def test_lockout_after_repeated_failures(home, client):
    configure(home)
    for _ in range(5):
        login(client, "faux-faux-faux")
    assert login(client).status_code == 429


def test_login_requires_json(home, client):
    configure(home)
    r = client.post("/auth/login", content=b'{"user":"admin"}', headers={"content-type": "text/plain"})
    assert r.status_code == 415


def test_logout_ends_session(home, client):
    configure(home)
    token = login(client).cookies.get(COOKIE)
    client.post("/auth/logout")
    client.cookies.clear()
    assert client.get("/auth/status").json()["authenticated"] is False
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers=ws_headers(token)):
            pass


def test_plugin_hook_still_needs_its_token(client):
    r = client.post("/hook", json={"profile": "default", "session_id": "s", "event": {"event": "run.started"}})
    assert r.status_code == 403
