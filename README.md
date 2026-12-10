# AutoInspect

<!-- Creado por CdeCasurpie — https://github.com/CdeCasurpie -->

App Android de inspecciones y panel administrativo. El bot anterior no forma parte de este repositorio.

- `mobile/`: Expo y TypeScript. Perfil local → Informes → Datos → Fotos → Resultado. Borradores en SQLite, fotos y PDFs en el almacenamiento privado de la app. El PDF se genera con HTML y `expo-print` y se muestra con un módulo Android `PdfRenderer`; no funciona el visor dentro de Expo Go.
- `server/`: FastAPI, Jinja y PostgreSQL. Mantiene catálogos, vinculaciones y actividad. No existe un endpoint para subir fotos o PDFs. El nombre, celular y textos libres nunca forman parte de la sincronización.

## Panel en local

Requiere [uv](https://docs.astral.sh/uv/) y Python 3.12. En `server/`:

```sh
uv sync --locked
cp .env.example .env
uv run python -m app.password
uv run python -c 'import secrets; print(secrets.token_urlsafe(48))'
```

Pega el primer resultado en `ADMIN_PASSWORD_HASH` (entre comillas simples, conserva los `$`) y el segundo en `SESSION_SECRET`. SQLite y `COOKIE_SECURE=false` son para local.

```sh
uv run --env-file .env alembic upgrade head
uv run --env-file .env uvicorn app.main:create_app --factory
```

Abre `http://127.0.0.1:8000/`. Crea departamentos y contratas, y en **Vinculaciones** genera un código de un solo uso para cada técnico (`TEC-014`, por ejemplo). El código vence en 24 horas. El alias es el único identificador humano visible en el panel. Si se revoca un dispositivo y se reconecta, emite otro código para el **mismo** alias para no atribuir a otro técnico la cola pendiente.

## Despliegue en Railway

1. Sube este repositorio nuevo a tu proveedor Git. En Railway crea un proyecto con un servicio PostgreSQL y un servicio web conectado al repositorio.
2. En **Settings** del servicio web configura **Root Directory** como `/server`, **Pre-deploy Command** como `alembic upgrade head` y **Healthcheck Path** como `/health`. El `Dockerfile` define el comando de inicio. Para servicios nuevos no uses el antiguo **Config File Path**.
3. En las variables del servicio web configura `DATABASE_URL` como referencia al PostgreSQL del proyecto, `SESSION_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` y `COOKIE_SECURE=true`. En Railway pega el hash como valor, sin las comillas del archivo `.env`. No se necesita un volumen para PDFs.
4. Genera el dominio HTTPS. Comprueba `/health`, entra al panel y carga los dos catálogos antes del piloto.

## APK para Android, sin Android Studio

En `mobile/`, con Node.js 22 o posterior:

```sh
npm ci
npm run typecheck
npx eas-cli login
npx eas-cli init
```

En el entorno **production** del proyecto EAS configura la variable pública `EXPO_PUBLIC_API_URL` con el dominio HTTPS de `mobile/.env.example`, sin `/api/v1`. En desarrollo puedes copiar `.env.example` a `.env` y cambiar el valor si usas otro servidor. Un APK sin esa variable funciona localmente, pero no puede vincularse ni sincronizar.

```sh
npm run apk
```

El perfil `entrega` produce **APK**, no AAB, para Android 7 o superior (API 24). Descarga el APK firmado a `mobile/releases/` y compártelo directamente. Conserva la **misma clave de firma y el mismo paquete** (`com.autoinspect.reportes`) para futuras versiones. Incrementa `expo.android.versionCode` antes de entregar una actualización. El APK y las claves no se versionan.

Para iterar con el visor nativo, haz un build con `--profile desarrollo`, instala ese APK y usa `npm start`. Un cambio al módulo nativo requiere recompilar el APK.

## Verificación

```sh
# Desde server/
uv run pytest -q
# Desde mobile/
npm run typecheck
node --test tests/pdf-metadata.test.mjs
```

La prueba del servidor migra una SQLite temporal y recorre autenticación, alta y desactivación de opciones, vinculación/revocación, deduplicación y rechazo de datos privados. Para repetir con PostgreSQL, configura `AUTOINSPECT_TEST_DATABASE_URL` apuntando **solo a una base desechable y vacía**.

Antes de entregar: instala el APK en un Android real, vincúlalo y descarga los catálogos. En modo avión, crea un informe y toma **dos fotos seguidas** desde **Tomar foto → Usar foto**. Debes seguir en Fotos y ver ambas miniaturas. Añade otra desde la galería, quítala, cierra y reabre el borrador, guarda el PDF, ábrelo y compártelo. Edita el título y verifica que Resultado se actualiza. Al reconectar con la app activa, confirma en la web que cada revisión aparece una vez. Instala después un APK firmado de versión superior sobre el anterior y comprueba que conserva el historial.

Los informes no tienen copia en la nube. Compartir un PDF crea una copia fuera de AutoInspect por decisión del usuario; desinstalar o perder el dispositivo puede borrar los informes no exportados. Los eventos que no alcancen a sincronizarse no aparecen en el panel.
