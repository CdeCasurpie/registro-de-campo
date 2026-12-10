import hashlib
import json
import re
import secrets
from collections import deque
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from time import monotonic, time
from typing import Annotated, TypeVar
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, Form, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pwdlib import PasswordHash
from pydantic import BaseModel, ValidationError
from sqlalchemy import insert, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.middleware.sessions import SessionMiddleware

from .db import Activation, AuditEvent, CatalogItem, Device, Settings, database_engine
from .schemas import AuditBatch, PairRequest, ReportSaved

KINDS = {"department": "Departamentos", "contractor": "Contratas"}
ALIAS_RE = re.compile(r"TEC-[0-9]{2,8}\Z")
TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{43}\Z")
ROOT = Path(__file__).resolve().parent
Schema = TypeVar("Schema", bound=BaseModel)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def now() -> int:
    return int(time())


def date_label(epoch: int | None) -> str:
    if epoch is None:
        return "—"
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%d/%m/%Y %H:%M UTC")


async def read_payload(request: Request, schema: type[Schema], limit: int) -> Schema:
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise HTTPException(413, "Solicitud demasiado grande.")
        data.extend(chunk)
    try:
        return schema.model_validate_json(data)
    except ValidationError:
        raise HTTPException(422, "Datos no válidos.") from None


def create_app(settings: Settings | None = None) -> FastAPI:
    config = settings or Settings.from_env()
    engine = database_engine(config.database_url)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        engine.dispose()

    app = FastAPI(title="AutoInspect", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(
        SessionMiddleware, secret_key=config.session_secret, session_cookie="autoinspect_admin",
        https_only=config.cookie_secure, same_site="lax", max_age=8 * 3600,
    )
    app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")
    templates = Jinja2Templates(directory=ROOT / "templates")
    templates.env.filters["date_label"] = date_label
    password_hasher = PasswordHash.recommended()
    login_attempts: deque[float] = deque()
    login_lock = Lock()

    def session() -> Iterator[Session]:
        with Session(engine) as db:
            yield db

    def signed_in(request: Request) -> bool:
        return request.session.get("admin") == config.admin_username

    def render(request: Request, template: str, status: int = 200, **context):
        csrf = request.session.setdefault("csrf", secrets.token_urlsafe(24))
        return templates.TemplateResponse(
            request, template, {"csrf": csrf, "signed_in": signed_in(request), **context},
            status_code=status,
            headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
                     "X-Content-Type-Options": "nosniff",
                     "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"},
        )

    def check_form(request: Request, csrf: str, *, require_admin: bool = True):
        expected = request.session.get("csrf", "")
        if not expected or not secrets.compare_digest(expected.encode(), csrf.encode()):
            raise HTTPException(403, "Formulario caducado. Recarga la página.")
        if require_admin and not signed_in(request):
            raise HTTPException(403, "Inicia sesión en el panel.")

    def device_for(db: Session, authorization: str) -> Device:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not TOKEN_RE.fullmatch(token):
            raise HTTPException(401, "Vinculación requerida.")
        device = db.scalar(select(Device).where(Device.token_hash == digest(token), Device.active))
        if device is None:
            raise HTTPException(401, "Vinculación requerida.")
        return device

    @app.get("/health")
    def health(db: Session = Depends(session)):
        db.execute(select(1))
        return {"ok": True}

    @app.get("/")
    def index(request: Request):
        return RedirectResponse("/admin/catalog/department" if signed_in(request) else "/admin/login", 303)

    @app.get("/admin/login")
    def login_page(request: Request):
        if signed_in(request):
            return RedirectResponse("/", 303)
        return render(request, "login.html")

    @app.post("/admin/login")
    def login(request: Request, csrf: str = Form(), username: str = Form(), password: str = Form()):
        check_form(request, csrf, require_admin=False)
        with login_lock:
            timestamp = monotonic()
            while login_attempts and timestamp - login_attempts[0] > 60:
                login_attempts.popleft()
            if len(login_attempts) >= 12:
                return render(request, "login.html", 429, error="Espera un minuto antes de volver a intentar.")
            login_attempts.append(timestamp)
        password_ok = len(password) <= 512 and password_hasher.verify(password, config.admin_password_hash)
        username_ok = secrets.compare_digest(username.encode(), config.admin_username.encode())
        if not (password_ok and username_ok):
            return render(request, "login.html", 401, error="Usuario o contraseña incorrectos.")
        request.session.clear()
        request.session["admin"] = config.admin_username
        return RedirectResponse("/", 303)

    @app.post("/admin/logout")
    def logout(request: Request, csrf: str = Form()):
        check_form(request, csrf)
        request.session.clear()
        return RedirectResponse("/admin/login", 303)

    def catalog_context(db: Session, kind: str) -> dict:
        if kind not in KINDS:
            raise HTTPException(404)
        items = db.scalars(select(CatalogItem).where(CatalogItem.kind == kind).order_by(
            CatalogItem.normalized,
        )).all()
        return {
            "kind": kind,
            "section": KINDS[kind],
            "items": [item for item in items if item.active],
            "inactive_items": [item for item in items if not item.active],
        }

    @app.get("/admin/catalog/{kind}")
    def catalog_page(request: Request, kind: str, db: Session = Depends(session)):
        if not signed_in(request):
            return RedirectResponse("/admin/login", 303)
        return render(request, "catalog.html", **catalog_context(db, kind))

    @app.post("/admin/catalog/{kind}")
    def save_catalog(
        request: Request, kind: str, csrf: str = Form(), name: str = Form(),
        item_id: UUID | None = Form(None), active: bool = Form(True), db: Session = Depends(session),
    ):
        check_form(request, csrf)
        if kind not in KINDS:
            raise HTTPException(404)
        name = " ".join(name.split())
        if not name or len(name) > 100 or len(name.casefold()) > 200:
            return render(request, "catalog.html", 422, error="Escribe un nombre de 1 a 100 caracteres.",
                          **catalog_context(db, kind))
        if item_id:
            row = db.get(CatalogItem, str(item_id))
            if row is None or row.kind != kind:
                raise HTTPException(404)
        else:
            row = CatalogItem(id=str(uuid4()), kind=kind)
            db.add(row)
        row.name, row.normalized, row.active = name, name.casefold(), active
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            return render(request, "catalog.html", 409, error="Ya existe una opción con ese nombre.",
                          **catalog_context(db, kind))
        return RedirectResponse(f"/admin/catalog/{kind}", 303)

    @app.post("/admin/catalog/{kind}/{item_id}/visibility")
    def catalog_visibility(
        request: Request, kind: str, item_id: UUID, csrf: str = Form(),
        active: bool = Form(), db: Session = Depends(session),
    ):
        check_form(request, csrf)
        item = db.get(CatalogItem, str(item_id))
        if item is None or item.kind != kind:
            raise HTTPException(404)
        # Keep the catalog ID and name for past audit entries.
        item.active = active
        db.commit()
        return RedirectResponse(f"/admin/catalog/{kind}", 303)

    @app.get("/admin/devices")
    def devices_page(request: Request, db: Session = Depends(session)):
        if not signed_in(request):
            return RedirectResponse("/admin/login", 303)
        return render(request, "devices.html", devices=db.scalars(select(Device).order_by(Device.alias)).all())

    @app.post("/admin/activations")
    def create_activation(request: Request, csrf: str = Form(), alias: str = Form(), db: Session = Depends(session)):
        check_form(request, csrf)
        alias = alias.strip().upper()
        devices = db.scalars(select(Device).order_by(Device.alias)).all()
        if not ALIAS_RE.fullmatch(alias):
            return render(request, "devices.html", 422, devices=devices, error="Usa un código como TEC-014.")
        code = secrets.token_urlsafe(18)
        expires_at = now() + 24 * 3600
        db.add(Activation(code_hash=digest(code), alias=alias, expires_at=expires_at))
        db.commit()
        return render(request, "devices.html", devices=devices, code=code, expires_at=expires_at)

    @app.post("/admin/devices/{device_id}/revoke")
    def revoke_device(request: Request, device_id: UUID, csrf: str = Form(), db: Session = Depends(session)):
        check_form(request, csrf)
        device = db.get(Device, str(device_id))
        if device is None:
            raise HTTPException(404)
        device.active = False
        db.commit()
        return RedirectResponse("/admin/devices", 303)

    @app.get("/admin/events")
    def events_page(
        request: Request, alias: str = Query("", max_length=32), kind: str = Query("", max_length=20),
        since: str = Query("", max_length=10), page: int = Query(1, ge=1, le=10000),
        db: Session = Depends(session),
    ):
        if not signed_in(request):
            return RedirectResponse("/admin/login", 303)
        command = select(AuditEvent, Device.alias).join(Device)
        if alias:
            command = command.where(Device.alias == alias.strip().upper())
        if kind in ("report_saved", "app_error"):
            command = command.where(AuditEvent.kind == kind)
        if since:
            try:
                threshold = datetime.strptime(since, "%Y-%m-%d").replace(tzinfo=timezone.utc).timestamp()
                command = command.where(AuditEvent.received_at >= int(threshold))
            except (ValueError, OverflowError):
                raise HTTPException(422, "Fecha no válida.") from None
        rows = db.execute(command.order_by(AuditEvent.received_at.desc(), AuditEvent.id.desc())
                          .offset((page - 1) * 50).limit(51)).all()
        catalog_names = {item.id: item.name for item in db.scalars(select(CatalogItem))}
        return render(request, "events.html", rows=rows[:50], has_next=len(rows) > 50, page=page,
                      alias=alias, kind=kind, since=since, catalog_names=catalog_names)

    @app.post("/api/v1/pair")
    async def pair(request: Request, db: Session = Depends(session)):
        payload = await read_payload(request, PairRequest, 1024)

        def pair_device():
            timestamp = now()
            claim = update(Activation).where(
                Activation.code_hash == digest(payload.code), Activation.used_at.is_(None),
                Activation.expires_at >= timestamp,
            )
            if payload.expected_alias:
                claim = claim.where(Activation.alias == payload.expected_alias)
            alias = db.scalar(claim.values(used_at=timestamp).returning(Activation.alias))
            if alias is None:
                raise HTTPException(400, "Código inválido, vencido, utilizado o de otro técnico.")
            token = secrets.token_urlsafe(32)
            db.add(Device(id=str(uuid4()), alias=alias, token_hash=digest(token), created_at=timestamp))
            db.commit()
            return JSONResponse({"token": token, "alias": alias}, headers={"Cache-Control": "no-store"})

        return await run_in_threadpool(pair_device)

    @app.get("/api/v1/catalogs")
    def catalogs(
        authorization: Annotated[str, Header()] = "",
        if_none_match: Annotated[str, Header()] = "",
        db: Session = Depends(session),
    ):
        device_for(db, authorization)
        select_items = select(CatalogItem).where(CatalogItem.active).order_by(CatalogItem.normalized, CatalogItem.id)
        result: dict[str, list[dict[str, str]]] = {"departments": [], "contractors": []}
        for item in db.scalars(select_items):
            result[f"{item.kind}s"].append({"id": item.id, "name": item.name})
        body = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()
        etag = f'"{hashlib.sha256(body).hexdigest()}"'
        headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
        if etag in [tag.strip() for tag in if_none_match.split(",")]:
            return Response(status_code=304, headers=headers)
        return Response(body, media_type="application/json", headers=headers)

    @app.post("/api/v1/events")
    async def events(
        request: Request, authorization: Annotated[str, Header()] = "", db: Session = Depends(session),
    ):
        batch = await read_payload(request, AuditBatch, 32 * 1024)

        def store_events():
            device = device_for(db, authorization)
            received_at = now()
            ids = {str(item_id) for event in batch.events if isinstance(event, ReportSaved)
                   for item_id in (event.department_id, event.contractor_id) if item_id}
            kinds = dict(db.execute(select(CatalogItem.id, CatalogItem.kind).where(CatalogItem.id.in_(ids))).all())
            records = []
            for event in batch.events:
                row = event.model_dump(mode="json")
                for kind in KINDS:
                    key = f"{kind}_id"
                    row[key] = row.get(key) if kinds.get(row.get(key)) == kind else None
                for key in ("error_code", "report_id", "revision", "photo_count"):
                    row.setdefault(key, None)
                records.append({**row, "device_id": device.id, "received_at": received_at})
            dialect = engine.dialect.name
            if dialect == "postgresql":
                db.execute(postgres_insert(AuditEvent).values(records).on_conflict_do_nothing())
            elif dialect == "sqlite":
                db.execute(sqlite_insert(AuditEvent).values(records).on_conflict_do_nothing())
            else:
                db.execute(insert(AuditEvent), records)
            device.last_seen_at = received_at
            db.commit()
            return {"accepted": [str(event.id) for event in batch.events]}

        return await run_in_threadpool(store_events)

    return app
