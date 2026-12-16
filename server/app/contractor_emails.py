import re

MAX_EMAILS = 30
MAX_EMAIL_LIST_LENGTH = MAX_EMAILS * 256

_ATOM = r"[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+"
_DOMAIN = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
_EMAIL = re.compile(rf"{_ATOM}(?:\.{_ATOM})*@(?:{_DOMAIN}\.)+{_DOMAIN}")


def parse_email_list(value: str) -> dict[str, str]:
    if len(value) > MAX_EMAIL_LIST_LENGTH:
        raise ValueError(f"Escribe como máximo {MAX_EMAILS} correos.")
    emails: dict[str, str] = {}
    for line, raw in enumerate(value.splitlines(), start=1):
        email = raw.strip()
        if not email:
            continue
        if len(email) > 254 or email.rfind("@") > 64 or not _EMAIL.fullmatch(email):
            raise ValueError(f"Revisa el correo de la línea {line}. Escribe una dirección por línea.")
        emails.setdefault(email.lower(), email)
    if len(emails) > MAX_EMAILS:
        raise ValueError(f"Escribe como máximo {MAX_EMAILS} correos.")
    return emails
