import os
import re
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from pwdlib import PasswordHash
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db import AuditEvent, Settings, database_engine, database_url
from app.main import create_app, now


def csrf(document: str) -> str:
    return re.search(r'name="csrf" value="([^"]+)"', document)[1]


def sign_in(client: TestClient):
    token = csrf(client.get("/admin/login").text)
    result = client.post("/admin/login", data={"csrf": token, "username": "admin", "password": "test-password-123"},
                         follow_redirects=False)
    assert result.status_code == 303
    return csrf(client.get("/admin/catalog/department").text)


@pytest.fixture
def service(tmp_path, monkeypatch):
    raw_url = os.getenv("AUTOINSPECT_TEST_DATABASE_URL") or f"sqlite:///{tmp_path / 'tests.sqlite3'}"
    monkeypatch.setenv("DATABASE_URL", raw_url)
    command.upgrade(Config(str(Path(__file__).parents[1] / "alembic.ini")), "head")
    url = database_url()
    settings = Settings(url, "test-secret-" * 5, "admin", PasswordHash.recommended().hash("test-password-123"), False)
    with TestClient(create_app(settings)) as client:
        yield client, url


def test_catalog_admin_pairing_and_audit(service):
    client, url = service
    assert client.get("/health").json() == {"ok": True}
    assert '<link rel="author" href="https://github.com/CdeCasurpie">' in client.get("/admin/login").text
    assert client.get("/admin/events", follow_redirects=False).headers["location"] == "/admin/login"
    assert client.get("/api/v1/catalogs").status_code == 401
    token = sign_in(client)
    assert client.post("/admin/catalog/department", data={"name": "Otro", "csrf": "incorrecto"}).status_code == 403
    assert client.post("/admin/catalog/department", data={"name": "Operación", "csrf": token}).status_code == 200
    assert client.post("/admin/catalog/contractor", data={"name": "Servicios", "csrf": token}).status_code == 200
    assert client.post("/admin/catalog/department", data={"name": "OPERACIÓN", "csrf": token}).status_code == 409

    activation = client.post("/admin/activations", data={"alias": "TEC-014", "csrf": token})
    code = re.search(r'id="activation-code">([^<]+)</code>', activation.text)[1]
    assert client.post("/api/v1/pair", json={"code": code, "expected_alias": "TEC-999"}).status_code == 400
    pairing = client.post("/api/v1/pair", json={"code": code}).json()
    assert pairing["alias"] == "TEC-014"
    assert client.post("/api/v1/pair", json={"code": code}).status_code == 400
    auth = {"Authorization": f"Bearer {pairing['token']}"}

    response = client.get("/api/v1/catalogs", headers=auth)
    catalogs = response.json()
    department = catalogs["departments"][0]["id"]
    contractor = catalogs["contractors"][0]["id"]
    cached = {**auth, "If-None-Match": response.headers["etag"]}
    assert client.get("/api/v1/catalogs", headers=cached).status_code == 304
    assert client.post("/admin/catalog/department", data={
        "csrf": token, "name": "Operación Norte", "item_id": department,
    }).status_code == 200
    path = f"/admin/catalog/department/{department}/visibility"
    assert "Eliminar Operación Norte" in client.get("/admin/catalog/department").text
    assert client.post(path, data={"csrf": "incorrecto", "active": "false"}).status_code == 403
    assert client.post(path.replace("department", "contractor"), data={"csrf": token, "active": "false"}).status_code == 404
    removed = client.post(path, data={"csrf": token, "active": "false"})
    assert "Eliminar Operación Norte" not in removed.text and "Restaurar Operación Norte" in removed.text
    assert client.get("/api/v1/catalogs", headers=cached).json()["departments"] == []
    assert client.post(path, data={"csrf": token, "active": "true"}).status_code == 200
    assert client.get("/api/v1/catalogs", headers=auth).json()["departments"][0]["id"] == department
    assert client.post(path, data={"csrf": token, "active": "false"}).status_code == 200

    report = {
        "id": str(uuid4()), "occurred_at": now(), "app_version": "1.0.0", "kind": "report_saved",
        "report_id": str(uuid4()), "revision": 1, "photo_count": 3,
        "department_id": department, "contractor_id": contractor,
    }
    error = {"id": str(uuid4()), "occurred_at": now(), "app_version": "1.0.0", "kind": "app_error",
             "error_code": "PDF_GENERATION_FAILED"}
    event_body = {"events": [report, error]}
    assert client.post("/api/v1/events", json=event_body).status_code == 401
    for _ in range(2):
        response = client.post("/api/v1/events", headers=auth, json=event_body)
        assert response.json()["accepted"] == [report["id"], error["id"]]
    assert client.post("/api/v1/events", headers=auth, json={
        "events": [{**report, "id": str(uuid4())}],
    }).status_code == 200
    assert client.post("/api/v1/events", headers=auth, json={
        "events": [{**report, "phone": "+123456789", "pdf": "content"}],
    }).status_code == 422
    assert client.post("/api/v1/events", headers=auth, content=b"x" * 35000).status_code == 413

    engine = database_engine(url)
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(AuditEvent)) == 2
    engine.dispose()
    page = client.get("/admin/events?kind=report_saved&alias=TEC-014").text
    assert "Operación Norte" in page and report["report_id"] in page and "PDF_GENERATION_FAILED" not in page
    assert "PDF_GENERATION_FAILED" in client.get("/admin/events?kind=app_error").text

    devices = client.get("/admin/devices").text
    path = re.search(r'action="(/admin/devices/[^"]+/revoke)"', devices)[1]
    assert client.post(path, data={"csrf": token}).status_code == 200
    assert client.get("/api/v1/catalogs", headers=auth).status_code == 401
    assert client.post("/api/v1/events", headers=auth, json=event_body).status_code == 401
