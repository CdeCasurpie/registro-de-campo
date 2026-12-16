import os
from dataclasses import dataclass

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Integer, String, UniqueConstraint, create_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def database_url() -> str:
    url = os.getenv("DATABASE_URL", "sqlite:///./autoinspect.sqlite3")
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            return f"postgresql+psycopg://{url[len(prefix):]}"
    return url


@dataclass(frozen=True)
class Settings:
    database_url: str
    session_secret: str
    admin_username: str
    admin_password_hash: str
    cookie_secure: bool = True
    activation_short_codes: bool = False

    @classmethod
    def from_env(cls):
        secret = os.getenv("SESSION_SECRET", "")
        password_hash = os.getenv("ADMIN_PASSWORD_HASH", "")
        if len(secret) < 32 or not password_hash.startswith("$argon2"):
            raise RuntimeError("Configura SESSION_SECRET y un ADMIN_PASSWORD_HASH de Argon2.")
        return cls(
            database_url(),
            secret,
            os.getenv("ADMIN_USERNAME", "admin"),
            password_hash,
            os.getenv("COOKIE_SECURE", "true").lower() == "true",
            os.getenv("ACTIVATION_SHORT_CODES", "false").strip().lower() == "true",
        )


def database_engine(url: str):
    return create_engine(url, pool_pre_ping=True)


class Base(DeclarativeBase):
    pass


class CatalogItem(Base):
    __tablename__ = "catalog_items"
    __table_args__ = (
        CheckConstraint("kind IN ('department', 'contractor')"),
        UniqueConstraint("kind", "normalized"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    kind: Mapped[str] = mapped_column(String(12), index=True)
    name: Mapped[str] = mapped_column(String(100))
    normalized: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Activation(Base):
    __tablename__ = "activations"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    alias: Mapped[str] = mapped_column(String(32))
    expires_at: Mapped[int] = mapped_column(Integer)
    used_at: Mapped[int | None] = mapped_column(Integer)


class ActivationAttemptWindow(Base):
    __tablename__ = "activation_attempt_windows"

    scope: Mapped[str] = mapped_column(String(64), primary_key=True)
    window: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    attempts: Mapped[int] = mapped_column(Integer)


class DepartmentContractor(Base):
    __tablename__ = "department_contractors"

    contractor_id: Mapped[str] = mapped_column(ForeignKey("catalog_items.id"), primary_key=True)
    department_id: Mapped[str] = mapped_column(ForeignKey("catalog_items.id"), primary_key=True, index=True)


class ContractorEmail(Base):
    __tablename__ = "contractor_emails"

    contractor_id: Mapped[str] = mapped_column(ForeignKey("catalog_items.id"), primary_key=True)
    normalized: Mapped[str] = mapped_column(String(254), primary_key=True)
    email: Mapped[str] = mapped_column(String(254))


class Penalty(Base):
    __tablename__ = "penalties"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    code: Mapped[str] = mapped_column(String(32), unique=True)
    description: Mapped[str] = mapped_column(String(200))
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class Device(Base):
    __tablename__ = "devices"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    alias: Mapped[str] = mapped_column(String(32), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[int] = mapped_column(Integer)
    last_seen_at: Mapped[int | None] = mapped_column(Integer)


class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (UniqueConstraint("device_id", "report_id", "revision"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20), index=True)
    occurred_at: Mapped[int] = mapped_column(Integer)
    received_at: Mapped[int] = mapped_column(Integer, index=True)
    app_version: Mapped[str] = mapped_column(String(24))
    report_id: Mapped[str | None] = mapped_column(String(36))
    revision: Mapped[int | None] = mapped_column(Integer)
    photo_count: Mapped[int | None] = mapped_column(Integer)
    department_id: Mapped[str | None] = mapped_column(ForeignKey("catalog_items.id"))
    contractor_id: Mapped[str | None] = mapped_column(ForeignKey("catalog_items.id"))
    error_code: Mapped[str | None] = mapped_column(String(32), index=True)
