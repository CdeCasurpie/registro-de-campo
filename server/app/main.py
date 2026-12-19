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
from sqlalchemy import delete, insert, select, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.middleware.sessions import SessionMiddleware

from .activation import activation_hash, allow_short_attempt, digest, issue_activation, refund_short_attempt, window_seconds
from .contractor_emails import MAX_EMAIL_LIST_LENGTH, MAX_EMAILS, parse_email_list
from .db import Activation, AuditEvent, CatalogItem, ContractorEmail, DepartmentContractor, Device, Penalty, Settings, database_engine
from .schemas import TECHNICIAN_ALIAS_PATTERN, AuditBatch, PairRequest, ReportSaved

KINDS = {"department": "Departamentos", "contractor": "Contratas"}
ALIAS_RE = re.compile(TECHNICIAN_ALIAS_PATTERN)
LEGACY_ALIAS_RE = re.compile(r"TEC-[0-9]{2,8}")
TOKEN_RE = re.compile(r"[A-Za-z0-9_-]{43}\Z")
PENALTY_RE = re.compile(r"[A-Z0-9][A-Z0-9._/-]{0,31}\Z")
NUMERIC_PENALTY_RE = re.compile(r"[0-9]+(?:\.[0-9]+)+")
ROOT = Path(__file__).resolve().parent
Schema = TypeVar("Schema", bound=BaseModel)


def now() -> int:
    return int(time())


def penalty_sort_key(item: Penalty) -> tuple[int, tuple[int, ...], str]:
    code = item.code
    if NUMERIC_PENALTY_RE.fullmatch(code):
        return (0, tuple(int(part) for part in code.split(".")), code)
    return (1, (), code)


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

    app = FastAPI(title="BenjiOr Reportes", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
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
        context = {
            "kind": kind,
            "section": KINDS[kind],
            "items": [item for item in items if item.active],
            "inactive_items": [item for item in items if not item.active],
        }
        if kind == "contractor":
            context["departments"] = db.scalars(select(CatalogItem).where(
                CatalogItem.kind == "department", CatalogItem.active,
            ).order_by(CatalogItem.normalized, CatalogItem.id)).all()
            links: dict[str, set[str]] = {}
            for link in db.scalars(select(DepartmentContractor)):
                links.setdefault(link.contractor_id, set()).add(link.department_id)
            context["links"] = links
            emails: dict[str, list[str]] = {}
            for contact in db.scalars(select(ContractorEmail).where(
                ContractorEmail.contractor_id.in_([item.id for item in context["items"]]),
            ).order_by(ContractorEmail.normalized)):
                emails.setdefault(contact.contractor_id, []).append(contact.email)
            context.update(emails=emails, max_emails=MAX_EMAILS, max_email_list_length=MAX_EMAIL_LIST_LENGTH)
        return context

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

    @app.post("/admin/catalog/contractor/{item_id}/departments")
    def set_contractor_departments(
        request: Request, item_id: UUID, csrf: str = Form(),
        department_ids: list[UUID] | None = Form(None), db: Session = Depends(session),
    ):
        check_form(request, csrf)
        contractor = db.get(CatalogItem, str(item_id), with_for_update=True)
        if contractor is None or contractor.kind != "contractor" or not contractor.active:
            raise HTTPException(404)
        selected = {str(department_id) for department_id in department_ids or []}
        departments = select(CatalogItem.id).where(CatalogItem.kind == "department", CatalogItem.active)
        if selected != set(db.scalars(departments.where(CatalogItem.id.in_(selected)))):
            return render(request, "catalog.html", 422, error="Elige departamentos activos.",
                          **catalog_context(db, "contractor"))
        current = set(db.scalars(select(DepartmentContractor.department_id).where(
            DepartmentContractor.contractor_id == contractor.id,
            DepartmentContractor.department_id.in_(departments),
        )))
        if current - selected:
            db.execute(delete(DepartmentContractor).where(
                DepartmentContractor.contractor_id == contractor.id,
                DepartmentContractor.department_id.in_(current - selected),
            ))
        db.add_all(DepartmentContractor(contractor_id=contractor.id, department_id=department_id)
                   for department_id in selected - current)
        db.commit()
        return RedirectResponse("/admin/catalog/contractor", 303)

    @app.post("/admin/catalog/contractor/{item_id}/emails")
    def set_contractor_emails(
        request: Request, item_id: UUID, csrf: str = Form(), emails: str = Form(""),
        db: Session = Depends(session),
    ):
        check_form(request, csrf)
        contractor = db.get(CatalogItem, str(item_id), with_for_update=True)
        if contractor is None or contractor.kind != "contractor" or not contractor.active:
            raise HTTPException(404)
        try:
            wanted = parse_email_list(emails)
        except ValueError as error:
            return render(request, "catalog.html", 422, error=str(error), edit_email_id=contractor.id,
                          entered_emails=emails[:MAX_EMAIL_LIST_LENGTH], **catalog_context(db, "contractor"))
        current = {contact.normalized: contact for contact in db.scalars(select(ContractorEmail).where(
            ContractorEmail.contractor_id == contractor.id,
        ))}
        for normalized, contact in current.items():
            if normalized not in wanted:
                db.delete(contact)
            else:
                contact.email = wanted[normalized]
        db.add_all(ContractorEmail(contractor_id=contractor.id, normalized=normalized, email=email)
                   for normalized, email in wanted.items() if normalized not in current)
        db.commit()
        return RedirectResponse(f"/admin/catalog/contractor#correos-{contractor.id}", 303)

    def penalty_context(db: Session) -> dict:
        options = sorted(db.scalars(select(Penalty)), key=penalty_sort_key)
        return {"items": [item for item in options if item.active],
                "inactive_items": [item for item in options if not item.active]}

    @app.get("/admin/penalties")
    def penalties_page(request: Request, db: Session = Depends(session)):
        if not signed_in(request):
            return RedirectResponse("/admin/login", 303)
        return render(request, "penalties.html", **penalty_context(db))

    @app.post("/admin/penalties")
    def save_penalty(
        request: Request, csrf: str = Form(), code: str = Form(), description: str = Form(),
        item_id: UUID | None = Form(None), db: Session = Depends(session),
    ):
        check_form(request, csrf)
        code, description = code.strip().upper(), " ".join(description.split())
        if not PENALTY_RE.fullmatch(code) or not 1 <= len(description) <= 200:
            return render(request, "penalties.html", 422, error="Escribe un código válido y una descripción de hasta 200 caracteres.",
                          **penalty_context(db))
        if item_id:
            item = db.get(Penalty, str(item_id))
            if item is None:
                raise HTTPException(404)
        else:
            item = Penalty(id=str(uuid4()), active=True)
            db.add(item)
        item.code, item.description = code, description
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            return render(request, "penalties.html", 409, error="Ese código de penalidad ya existe.",
                          **penalty_context(db))
        return RedirectResponse("/admin/penalties", 303)

    @app.post("/admin/penalties/{item_id}/visibility")
    def penalty_visibility(
        request: Request, item_id: UUID, csrf: str = Form(),
        active: bool = Form(), db: Session = Depends(session),
    ):
        check_form(request, csrf)
        item = db.get(Penalty, str(item_id))
        if item is None:
            raise HTTPException(404)
        item.active = active
        db.commit()
        return RedirectResponse("/admin/penalties", 303)

    @app.get("/admin/devices")
    def devices_page(request: Request, db: Session = Depends(session)):
        if not signed_in(request):
            return RedirectResponse("/admin/login", 303)
        return render(request, "devices.html", devices=db.scalars(select(Device).order_by(Device.alias)).all(),
                      short_codes=config.activation_short_codes)

    @app.post("/admin/activations")
    def create_activation(request: Request, csrf: str = Form(), alias: str = Form(), db: Session = Depends(session)):
        check_form(request, csrf)
        alias = alias.strip().upper()
        devices = db.scalars(select(Device).order_by(Device.alias)).all()
        context = {"devices": devices, "short_codes": config.activation_short_codes}
        if not ALIAS_RE.fullmatch(alias):
            return render(request, "devices.html", 422,
                          error="Usa de 1 a 32 caracteres: letras, números, guiones o guiones bajos. Empieza con una letra o número.",
                          **context)
        if not config.activation_short_codes and not LEGACY_ALIAS_RE.fullmatch(alias):
            return render(request, "devices.html", 422,
                          error="Para usar un alias libre, habilita los códigos de seis dígitos. El modo anterior requiere TEC-014 o similar.",
                          **context)
        try:
            code, expires_at = issue_activation(db, config.session_secret, alias, now(), config.activation_short_codes)
        except RuntimeError:
            return render(request, "devices.html", 503, error="No se pudo crear el código. Vuelve a intentarlo.", **context)
        return render(request, "devices.html", code=code, expires_at=expires_at, **context)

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
        # Use the server's peer address, not a client-supplied identification header.
        peer = request.client.host if request.client else "unknown"

        def pair_device():
            timestamp = now()
            if len(payload.code) == 6 and not allow_short_attempt(db, config.session_secret, peer, timestamp):
                raise HTTPException(429, "Demasiados intentos. Espera antes de volver a intentar.",
                                    headers={"Retry-After": str(window_seconds - timestamp % window_seconds)})
            claim = update(Activation).where(
                Activation.code_hash == activation_hash(config.session_secret, payload.code), Activation.used_at.is_(None),
                Activation.expires_at > timestamp,
            )
            if payload.expected_alias:
                claim = claim.where(Activation.alias == payload.expected_alias)
            alias = db.scalar(claim.values(used_at=timestamp).returning(Activation.alias))
            if alias is None:
                raise HTTPException(400, "Código inválido, vencido, utilizado o de otro técnico.")
            token = secrets.token_urlsafe(32)
            db.add(Device(id=str(uuid4()), alias=alias, token_hash=digest(token), created_at=timestamp))
            if len(payload.code) == 6:
                refund_short_attempt(db, config.session_secret, peer, timestamp)
            db.commit()
            return JSONResponse({"token": token, "alias": alias}, headers={"Cache-Control": "no-store"})

        return await run_in_threadpool(pair_device)

    @app.get("/api/v1/catalogs")
    def catalogs(
        authorization: Annotated[str, Header()] = "",
        if_none_match: Annotated[str, Header()] = "",
        include: Annotated[str, Query()] = "",
        db: Session = Depends(session),
    ):
        device_for(db, authorization)
        select_items = select(CatalogItem).where(CatalogItem.active).order_by(CatalogItem.normalized, CatalogItem.id)
        result: dict[str, list[dict[str, str]]] = {
            "departments": [], "contractors": [], "contractor_links": [], "penalties": [],
        }
        for item in db.scalars(select_items):
            result[f"{item.kind}s"].append({"id": item.id, "name": item.name})
        department_ids = {item["id"] for item in result["departments"]}
        contractor_ids = {item["id"] for item in result["contractors"]}
        relations = select(DepartmentContractor).where(
            DepartmentContractor.department_id.in_(department_ids),
            DepartmentContractor.contractor_id.in_(contractor_ids),
        ).order_by(DepartmentContractor.department_id, DepartmentContractor.contractor_id)
        result["contractor_links"] = [
            {"department_id": link.department_id, "contractor_id": link.contractor_id}
            for link in db.scalars(relations)
        ]
        result["penalties"] = [
            {"id": item.id, "code": item.code, "description": item.description}
            for item in sorted(db.scalars(select(Penalty).where(Penalty.active)), key=penalty_sort_key)
        ]
        # The opt-in does not add any contact fields to the legacy response.
        if include == "contractor_emails":
            result["contractor_emails"] = [
                {"contractor_id": contact.contractor_id, "email": contact.email}
                for contact in db.scalars(select(ContractorEmail).where(
                    ContractorEmail.contractor_id.in_(contractor_ids),
                ).order_by(ContractorEmail.contractor_id, ContractorEmail.normalized))
            ]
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
