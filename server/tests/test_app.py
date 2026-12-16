import hashlib
import json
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

from app.db import Activation, AuditEvent, CatalogItem, ContractorEmail, Device, Settings, database_engine, database_url
from app.activation import activation_hash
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
def service(tmp_path, monkeypatch, request):
    raw_url = os.getenv("AUTOINSPECT_TEST_DATABASE_URL") or f"sqlite:///{tmp_path / 'tests.sqlite3'}"
    monkeypatch.setenv("DATABASE_URL", raw_url)
    command.upgrade(Config(str(Path(__file__).parents[1] / "alembic.ini")), "head")
    url = database_url()
    settings = Settings(url, "test-secret-" * 5, "admin", PasswordHash.recommended().hash("test-password-123"),
                        False, getattr(request, "param", False))
    with TestClient(create_app(settings)) as client:
        yield client, url


def test_admin_navigation_marks_exactly_one_current_page(service):
    client, _ = service
    login = client.get("/admin/login").text
    assert 'aria-label="Panel"' not in login
    assert "<title>Generador de Informes</title>" in login
    token = sign_in(client)
    for path in ("/admin/catalog/department", "/admin/catalog/contractor", "/admin/penalties",
                 "/admin/events", "/admin/devices"):
        response = client.get(path)
        assert response.status_code == 200
        assert "<h1>Generador de Informes</h1>" in response.text
        assert " · Generador de Informes</title>" in response.text
        assert re.findall(r'<a href="([^"]+)" aria-current="page">', response.text) == [path]
    filtered = client.get("/admin/events?kind=report_saved")
    assert '<a href="/admin/events" aria-current="page">' in filtered.text
    activation = client.post("/admin/activations", data={"alias": "TEC-123", "csrf": token})
    assert activation.status_code == 200
    assert '<a href="/admin/devices" aria-current="page">' in activation.text


def test_admin_catalog_labels_distinguish_new_and_existing_items(service):
    client, _ = service
    token = sign_in(client)
    for kind, new_label, row_label in [
        ("department", "Nombre nuevo departamento", "Departamento"),
        ("contractor", "Nombre nueva contrata", "Contrata"),
    ]:
        path = f"/admin/catalog/{kind}"
        for name in ("Norte", "Sur"):
            response = client.post(path, data={"csrf": token, "name": name})
            assert response.status_code == 200
        assert f'<label>{new_label} <input' in response.text
        assert f'<label>{row_label} 1 <input name="name" maxlength="100" required value="Norte">' in response.text
        assert f'<label>{row_label} 2 <input name="name" maxlength="100" required value="Sur">' in response.text

    for code in ("P-01", "P-02"):
        response = client.post("/admin/penalties", data={"csrf": token, "code": code, "description": "Descripción"})
        assert response.status_code == 200
    assert "<label>Código de nueva penalidad" in response.text
    assert "<label>Descripción de nueva penalidad" in response.text
    assert ">Penalidad 1</h3>" in response.text and ">Penalidad 2</h3>" in response.text


def test_penalties_sort_by_numeric_segments_in_panel_and_api(service):
    client, _ = service
    token = sign_in(client)
    expected = ["1.10", "2.01", "2.1", "2.2", "2.3", "2.3.4", "2.3.12", "2.9", "2.10", "2.11", "2.A", "A-01", "P-02"]
    for code in reversed(expected):
        page = client.post("/admin/penalties", data={"csrf": token, "code": code, "description": "Evidencia"})
        assert page.status_code == 200
    assert re.findall(r'name="code" value="([^"]+)"', page.text) == expected

    activation = client.post("/admin/activations", data={"alias": "TEC-016", "csrf": token})
    code = re.search(r'id="activation-code">([^<]+)</code>', activation.text)[1]
    pairing = client.post("/api/v1/pair", json={"code": code}).json()
    auth = {"Authorization": f"Bearer {pairing['token']}"}
    path = "/api/v1/catalogs"
    for endpoint in (path, f"{path}?include=contractor_emails"):
        result = client.get(endpoint, headers=auth)
        assert result.status_code == 200
        ordered = result.json()
        assert [item["code"] for item in ordered["penalties"]] == expected
        ordered["penalties"].sort(key=lambda item: item["code"])
        alphabetical = json.dumps(ordered, ensure_ascii=False, separators=(",", ":")).encode()
        old_etag = f'"{hashlib.sha256(alphabetical).hexdigest()}"'
        assert client.get(endpoint, headers={**auth, "If-None-Match": old_etag}).status_code == 200
        assert client.get(endpoint, headers={**auth, "If-None-Match": result.headers["etag"]}).status_code == 304

    ids = {item["code"]: item["id"] for item in client.get(path, headers=auth).json()["penalties"]}
    for code in ("2.10", "2.2"):
        page = client.post(f"/admin/penalties/{ids[code]}/visibility", data={"csrf": token, "active": "false"})
        assert page.status_code == 200
    assert re.findall(r'<span>([^<]+) · Evidencia</span>', page.text) == ["2.2", "2.10"]
    assert [item["code"] for item in client.get(path, headers=auth).json()["penalties"]] == [
        code for code in expected if code not in ("2.10", "2.2")
    ]


def test_contractor_emails_are_optional_and_do_not_change_legacy_response(service):
    client, _ = service
    api = "/api/v1/catalogs"
    extended = f"{api}?include=contractor_emails"
    assert client.get(extended).status_code == 401
    token = sign_in(client)
    for kind, name in [("contractor", "Norte"), ("contractor", "Sur"), ("department", "Lima")]:
        assert client.post(f"/admin/catalog/{kind}", data={"csrf": token, "name": name}).status_code == 200

    activation = client.post("/admin/activations", data={"alias": "TEC-015", "csrf": token})
    code = re.search(r'id="activation-code">([^<]+)</code>', activation.text)[1]
    pairing = client.post("/api/v1/pair", json={"code": code}).json()
    auth = {"Authorization": f"Bearer {pairing['token']}"}
    legacy = client.get(api, headers=auth)
    north, south = legacy.json()["contractors"]
    department = legacy.json()["departments"][0]
    assert set(legacy.json()) == {"departments", "contractors", "contractor_links", "penalties"}
    first = client.get(extended, headers={**auth, "If-None-Match": legacy.headers["etag"]})
    assert first.status_code == 200 and first.json()["contractor_emails"] == []
    path = f"/admin/catalog/contractor/{north['id']}/emails"
    assert client.post(path, data={"csrf": "incorrecto", "emails": "x@example.com"}).status_code == 403
    assert client.post(path.replace(north["id"], department["id"]), data={"csrf": token}).status_code == 404
    saved = client.post(path, data={"csrf": token, "emails": "  Mesa@example.com\nmesa@example.COM\ncampo@example.com  "})
    assert saved.status_code == 200 and "Correos · Norte (2)" in saved.text
    assert "Correos · Sur (0)" in saved.text
    error = client.post(path, data={"csrf": token, "emails": "nuevo@example.com\ncorreo no válido"})
    assert error.status_code == 422 and "línea 2" in error.text and "correo no válido" in error.text
    too_many = "\n".join(f"correo{i}@example.com" for i in range(31))
    assert client.post(path, data={"csrf": token, "emails": too_many}).status_code == 422

    latest_legacy = client.get(api, headers=auth)
    assert latest_legacy.content == legacy.content
    assert latest_legacy.headers["etag"] == legacy.headers["etag"]
    assert client.get(api, headers={**auth, "If-None-Match": legacy.headers["etag"]}).status_code == 304
    updated = client.get(extended, headers={**auth, "If-None-Match": first.headers["etag"]})
    assert updated.status_code == 200
    assert updated.json()["contractor_emails"] == [
        {"contractor_id": north["id"], "email": "campo@example.com"},
        {"contractor_id": north["id"], "email": "Mesa@example.com"},
    ]
    assert client.get(extended, headers={**auth, "If-None-Match": updated.headers["etag"]}).status_code == 304

    visibility = f"/admin/catalog/contractor/{north['id']}/visibility"
    assert client.post(visibility, data={"csrf": token, "active": "false"}).status_code == 200
    assert client.get(extended, headers=auth).json()["contractor_emails"] == []
    assert client.post(path, data={"csrf": token, "emails": ""}).status_code == 404
    assert client.post(visibility, data={"csrf": token, "active": "true"}).status_code == 200
    assert client.get(extended, headers=auth).json()["contractor_emails"] == updated.json()["contractor_emails"]
    assert client.post(path.replace(north["id"], south["id"]), data={"csrf": token, "emails": "sur@example.com"}).status_code == 200
    cleared = client.post(path, data={"csrf": token, "emails": ""})
    assert cleared.status_code == 200 and "Correos · Norte (0)" in cleared.text
    assert client.get(extended, headers=auth).json()["contractor_emails"] == [
        {"contractor_id": south["id"], "email": "sur@example.com"},
    ]


def test_contractor_emails_migration_preserves_existing_contractors(tmp_path, monkeypatch):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'migration.sqlite3'}")
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    command.upgrade(config, "0002_catalogs")
    engine = database_engine(database_url())
    item_id = str(uuid4())
    with Session(engine) as session:
        session.add(CatalogItem(id=item_id, kind="contractor", name="Contrata anterior", normalized="contrata anterior"))
        session.commit()
    command.upgrade(config, "head")
    with Session(engine) as session:
        assert session.get(CatalogItem, item_id).name == "Contrata anterior"
        assert session.scalars(select(ContractorEmail)).all() == []
    engine.dispose()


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
    assert client.post("/admin/catalog/department", data={"name": "Puno", "csrf": token}).status_code == 200
    assert client.post("/admin/catalog/department", data={"name": "OPERACIÓN", "csrf": token}).status_code == 409

    assert client.post("/admin/activations", data={"alias": "LIMA-01", "csrf": token}).status_code == 422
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
    second = catalogs["departments"][1]["id"]
    contractor = catalogs["contractors"][0]["id"]
    assert catalogs["contractor_links"] == []
    assert catalogs["penalties"] == []
    cached = {**auth, "If-None-Match": response.headers["etag"]}
    assert client.get("/api/v1/catalogs", headers=cached).status_code == 304
    link = f"/admin/catalog/contractor/{contractor}/departments"
    assert client.post(link, data={"csrf": token, "department_ids": contractor}).status_code == 422
    result = client.post(link, data={"csrf": token, "department_ids": [department, second]})
    assert result.status_code == 200 and "Guardar departamentos" in result.text
    linked_catalogs = client.get("/api/v1/catalogs", headers=cached)
    assert linked_catalogs.status_code == 200
    assert {item["department_id"] for item in linked_catalogs.json()["contractor_links"]} == {department, second}
    assert all(item["contractor_id"] == contractor for item in linked_catalogs.json()["contractor_links"])

    assert client.get("/admin/penalties").status_code == 200
    penalty = {"csrf": token, "code": "p-01", "description": "Evidencia incompleta"}
    assert client.post("/admin/penalties", data=penalty).status_code == 200
    assert client.post("/admin/penalties", data=penalty).status_code == 409
    penalties = client.get("/api/v1/catalogs", headers=auth).json()["penalties"]
    assert penalties[0]["code"] == "P-01" and penalties[0]["description"] == "Evidencia incompleta"
    path = f"/admin/penalties/{penalties[0]['id']}/visibility"
    assert client.post(path, data={"csrf": token, "active": "false"}).status_code == 200
    assert client.get("/api/v1/catalogs", headers=auth).json()["penalties"] == []
    assert client.post(path, data={"csrf": token, "active": "true"}).status_code == 200
    assert client.get("/api/v1/catalogs", headers=auth).json()["penalties"] == penalties
    assert client.post("/admin/catalog/department", data={
        "csrf": token, "name": "Operación Norte", "item_id": department,
    }).status_code == 200
    path = f"/admin/catalog/department/{department}/visibility"
    assert "Eliminar Operación Norte" in client.get("/admin/catalog/department").text
    assert client.post(path, data={"csrf": "incorrecto", "active": "false"}).status_code == 403
    assert client.post(path.replace("department", "contractor"), data={"csrf": token, "active": "false"}).status_code == 404
    removed = client.post(path, data={"csrf": token, "active": "false"})
    assert "Eliminar Operación Norte" not in removed.text and "Restaurar Operación Norte" in removed.text
    filtered = client.get("/api/v1/catalogs", headers=cached).json()
    assert filtered["departments"] == [{"id": second, "name": "Puno"}]
    assert filtered["contractor_links"] == [{"department_id": second, "contractor_id": contractor}]
    assert client.post(path, data={"csrf": token, "active": "true"}).status_code == 200
    restored = client.get("/api/v1/catalogs", headers=auth).json()
    assert restored["departments"][0]["id"] == department
    assert len(restored["contractor_links"]) == 2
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
        "events": [{**report, "phone": "+123456789", "pdf": "content", "penalties": ["P-01"]}],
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


@pytest.mark.parametrize("service", [True], indirect=True)
def test_short_activation_single_use_and_rate_limit(service, monkeypatch):
    client, url = service
    token = sign_in(client)
    timestamp = 2_000_000_010
    monkeypatch.setattr("app.main.now", lambda: timestamp)
    # Include a live collision: issuing the second code cannot replace the first.
    codes = iter([123, 123, 456])
    monkeypatch.setattr("app.activation.secrets.randbelow", lambda _: next(codes))
    assert client.post("/admin/activations", data={"alias": "LIMA/01", "csrf": token}).status_code == 422
    first = client.post("/admin/activations", data={"alias": " lima-01 ", "csrf": token})
    second = client.post("/admin/activations", data={"alias": "027", "csrf": token})
    assert 'id="activation-code">000123</code>' in first.text
    assert 'id="copy-activation-code"' in first.text
    assert 'src="/static/copy-activation.js"' in first.text
    assert client.get("/static/copy-activation.js").status_code == 200
    assert 'id="activation-code">000456</code>' in second.text
    assert "15 minutos" in second.text
    engine = database_engine(url)
    with Session(engine) as db:
        row = db.get(Activation, activation_hash("test-secret-" * 5, "000123"))
        assert row.alias == "LIMA-01" and row.expires_at == timestamp + 900
        assert db.get(Activation, "000123") is None
    engine.dispose()
    assert client.post("/api/v1/pair", json={"code": "000123", "expected_alias": "027"}).status_code == 400
    paired = client.post("/api/v1/pair", json={"code": "000123", "expected_alias": "LIMA-01"})
    assert paired.json()["alias"] == "LIMA-01"
    auth = {"Authorization": f"Bearer {paired.json()['token']}"}
    assert client.get("/api/v1/catalogs", headers=auth).status_code == 200
    assert client.post("/api/v1/pair", json={"code": "000123"}).status_code == 400
    assert client.post("/api/v1/pair", json={"code": "00123"}).status_code == 422
    timestamp += 901
    assert client.post("/api/v1/pair", json={"code": "000456"}).status_code == 400
    for _ in range(7):
        assert client.post("/api/v1/pair", json={"code": "000999"}).status_code == 400
    blocked = client.post("/api/v1/pair", json={"code": "000999"})
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 0


def test_upgrade_preserves_existing_department_and_device(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'existing.sqlite3'}"
    monkeypatch.setenv("DATABASE_URL", url)
    migration = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    command.upgrade(migration, "0001_initial")
    engine = database_engine(url)
    department, device = str(uuid4()), str(uuid4())
    old_token = "T" * 43
    with Session(engine) as db:
        db.add(CatalogItem(id=department, kind="department", name="Lima", normalized="lima"))
        db.add(Device(id=device, alias="TEC-030", token_hash=activation_hash("test", old_token), created_at=now()))
        db.commit()
    engine.dispose()
    command.upgrade(migration, "head")
    settings = Settings(url, "local-test-" * 5, "admin", PasswordHash.recommended().hash("test-password-123"), False)
    with TestClient(create_app(settings)) as client:
        expected = {"departments": [{"id": department, "name": "Lima"}], "contractors": [],
                    "contractor_links": [], "penalties": []}
        assert client.get("/api/v1/catalogs", headers={"Authorization": f"Bearer {old_token}"}).json() == expected
