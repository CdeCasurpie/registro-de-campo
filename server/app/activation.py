import hashlib
import hmac
import secrets

from sqlalchemy import delete, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from .db import Activation, ActivationAttemptWindow

short_lifetime = 15 * 60
window_seconds = 5 * 60
peer_attempt_limit = 8
global_attempt_limit = 60


def digest(value: str) -> str:
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def private_digest(secret: str, scope: str, value: str) -> str:
    return hmac.new(secret.encode(), f"autoinspect:{scope}:{value}".encode(), hashlib.sha256).hexdigest()


def activation_hash(secret: str, code: str) -> str:
    if len(code) == 6:
        return private_digest(secret, "activation-code", code)
    return digest(code)


def insert_for(db: Session, model):
    return (postgres_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert)(model)


def issue_activation(db: Session, secret: str, alias: str, timestamp: int, short: bool) -> tuple[str, int]:
    db.execute(delete(ActivationAttemptWindow).where(
        ActivationAttemptWindow.window < timestamp // window_seconds - 1,
    ))
    expires_at = timestamp + (short_lifetime if short else 24 * 3600)
    for _ in range(10):
        code = f"{secrets.randbelow(1_000_000):06d}" if short else secrets.token_urlsafe(18)
        record = insert_for(db, Activation).values(
            code_hash=activation_hash(secret, code), alias=alias, expires_at=expires_at, used_at=None,
        )
        # Never reuse a displayed code while it can still be valid.
        issued = db.scalar(record.on_conflict_do_update(
            index_elements=[Activation.code_hash],
            set_={"alias": alias, "expires_at": expires_at, "used_at": None},
            where=Activation.expires_at <= timestamp,
        ).returning(Activation.code_hash))
        if issued:
            db.commit()
            return code, expires_at
    db.rollback()
    raise RuntimeError("No se pudo emitir un código de activación.")


def allow_short_attempt(db: Session, secret: str, peer: str, timestamp: int) -> bool:
    window = timestamp // window_seconds
    for scope, maximum in (
        (private_digest(secret, "activation-peer", peer), peer_attempt_limit),
        ("global", global_attempt_limit),
    ):
        attempts = insert_for(db, ActivationAttemptWindow).values(scope=scope, window=window, attempts=1)
        consumed = db.scalar(attempts.on_conflict_do_update(
            index_elements=[ActivationAttemptWindow.scope, ActivationAttemptWindow.window],
            set_={"attempts": ActivationAttemptWindow.attempts + 1},
            where=ActivationAttemptWindow.attempts < maximum,
        ).returning(ActivationAttemptWindow.attempts))
        if consumed is None:
            db.rollback()
            return False
    # Persist failed guesses too, even when the code claim is rolled back.
    db.commit()
    return True


def refund_short_attempt(db: Session, secret: str, peer: str, timestamp: int):
    # Rate-limit wrong codes, not successful onboarding of technicians behind the same proxy.
    for scope in (private_digest(secret, "activation-peer", peer), "global"):
        db.execute(update(ActivationAttemptWindow).where(
            ActivationAttemptWindow.scope == scope,
            ActivationAttemptWindow.window == timestamp // window_seconds,
            ActivationAttemptWindow.attempts > 0,
        ).values(attempts=ActivationAttemptWindow.attempts - 1))
