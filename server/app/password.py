from getpass import getpass

from pwdlib import PasswordHash


def main():
    password = getpass("Contraseña de administrador (al menos 12 caracteres): ")
    if len(password) < 12 or password != getpass("Repítela: "):
        raise SystemExit("Las contraseñas no coinciden o son demasiado cortas.")
    print(PasswordHash.recommended().hash(password))


if __name__ == "__main__":
    main()
