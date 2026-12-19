# BenjiOr Reportes

<!-- Creado por CdeCasurpie — https://github.com/CdeCasurpie -->

App Android de inspecciones y panel administrativo. El bot anterior no forma parte de este repositorio.

- `mobile/`: Expo y TypeScript. Perfil local → Informes → Datos → Fotos → Resultado. Desde **Mi perfil** se cambia el nombre o alias para informes nuevos, y desde **Datos → Preparado por** se cambia el autor de cada informe. El celular no se incluye en el PDF. Borradores en SQLite, fotos y PDFs en el almacenamiento privado de la app. `local-pdf` genera informes A4 con `PdfDocument`: encabezado y tabla de la plantilla de referencia, tipografía Liberation Sans (compatible en métricas con Helvetica), descripción de figura a la izquierda y foto con pie a la derecha. Las **Observaciones generales** de Datos son opcionales y se imprimen entre la evidencia y las penalidades. El visor usa `PdfRenderer`. No requiere LaTeX, WebView ni Internet; se requiere un APK propio, no Expo Go.
- `server/`: FastAPI, Jinja y PostgreSQL. Mantiene catálogos, correos administrativos por contrata, vinculaciones y actividad. No existe un endpoint para subir fotos o PDFs. El nombre del autor, su celular y los textos del informe nunca forman parte de la sincronización.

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

Abre `http://127.0.0.1:8000/`. Crea departamentos y contratas y, en cada fila de **Contratas → Departamentos**, marca los departamentos en los que puede elegirse. Carga los códigos oficiales en **Penalidades**. Nada se precarga con datos de ejemplo en producción.

En **Vinculaciones** el alias identifica al técnico en el panel y es distinto del código que se ingresa en el teléfono. Con `ACTIVATION_SHORT_CODES=true` puedes usar alias como `LIMA-01`, `CUADRILLA_2` o `027` desde el APK 1.1.1, y el código es de seis dígitos, de un solo uso y vence en 15 minutos. En el modo anterior solo se emiten códigos de 24 caracteres con alias `TEC-014` o similar para conservar la compatibilidad. Si se revoca un dispositivo y se reconecta, emite otro código para el **mismo** alias para no atribuir a otro técnico la cola pendiente.

## Despliegue en Railway

1. Sube este repositorio nuevo a tu proveedor Git. En Railway crea un proyecto con un servicio PostgreSQL y un servicio web conectado al repositorio.
2. En **Settings** del servicio web configura **Root Directory** como `/server`, **Pre-deploy Command** como `alembic upgrade head` y **Healthcheck Path** como `/health`. El `Dockerfile` define el comando de inicio. Para servicios nuevos no uses el antiguo **Config File Path**.
3. En las variables del servicio web configura `DATABASE_URL` como referencia al PostgreSQL del proyecto, `SESSION_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` y `COOKIE_SECURE=true`. En Railway pega el hash como valor, sin las comillas del archivo `.env`. No se necesita un volumen para PDFs.
4. Genera el dominio HTTPS. Comprueba `/health`, entra al panel y carga los dos catálogos antes del piloto.

### Actualizar Railway y los teléfonos desde la versión anterior

1. Sube el código y deja que Railway ejecute `alembic upgrade head` antes del despliegue. La migración `0002_catalogs` agrega las tablas de asociaciones, penalidades y límites de intentos. No borra los catálogos, vínculos o registros existentes.
2. Carga las asociaciones **Contratas → Departamentos** y el catálogo **Penalidades** en el panel. Las contratas existentes no se asignan automáticamente. Una contrata sin asociaciones no aparece en el selector filtrado del APK 1.1.0; se puede escribir a mano.
3. Instala el APK 1.1.0 sobre la versión anterior. Con la app abierta y conectada, verifica que se actualizan los catálogos. Los teléfonos ya vinculados conservan sus credenciales y no necesitan otro código.
4. Cuando los equipos que se vayan a vincular tengan el APK 1.1.1, agrega `ACTIVATION_SHORT_CODES=true` en **Variables** del servicio web y aplica los cambios. No cambies `SESSION_SECRET`: es la clave existente que protege los códigos de seis dígitos. El APK 1.1.0 admite seis dígitos con alias `TEC-...`; los APK anteriores ya vinculados siguen funcionando.

**Compartir PDF:** la app propone `Contrata_11Dic26_Título.pdf` con la fecha del informe y permite editar el nombre antes de compartir. El nombre no cambia el contenido, la revisión ni el registro. El icono de compartir general abre el menú de Android. **Compartir por correo** permite elegir un cliente instalado compatible (por ejemplo, Gmail, Outlook o Samsung Email). La app elegida recibe el PDF adjunto, los destinatarios, el asunto, las penalidades del informe (si las hay) y la firma de **Preparado por**. El usuario revisa y envía el mensaje desde su correo. Las penalidades no se incluyen en los eventos enviados al servidor.

**Correos por contrata (APK 1.1.13):** primero despliega el servidor con `alembic upgrade head`. La migración `0003_contractor_emails` solo crea la tabla de destinatarios y no cambia datos previos. Carga las direcciones en **Contratas → Correos** (una por línea). La consulta antigua de catálogos conserva sus datos y su ETag; solo el APK nuevo solicita los correos y guarda la última lista sincronizada en la caché existente de SQLite. Si una contrata se escribió a mano o no tiene correos disponibles, es posible abrir el mensaje sin destinatarios para completarlos en el cliente.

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
node --test tests/*.test.mjs
```

Las pruebas del servidor migran una SQLite temporal y verifican autenticación, asociaciones, penalidades, expiración y límite de intentos de los códigos, vinculación/revocación, deduplicación y rechazo de datos privados. Para repetir con PostgreSQL, configura `AUTOINSPECT_TEST_DATABASE_URL` apuntando **solo a una base desechable y vacía**.

Antes de entregar: instala el APK en un Android real, vincúlalo y descarga los catálogos. En modo avión, crea un informe y toma **dos fotos seguidas** desde **Tomar foto → Usar foto**. Debes seguir en Fotos y ver ambas miniaturas. Añade otra desde la galería, quítala, cierra y reabre el borrador, guarda el PDF, ábrelo y compártelo. Edita el título y verifica que Resultado se actualiza. Al reconectar con la app activa, confirma en la web que cada revisión aparece una vez. Instala después un APK firmado de versión superior sobre el anterior y comprueba que conserva el historial.

Los informes no tienen copia en la nube. Compartir un PDF crea una copia fuera de BenjiOr Reportes por decisión del usuario; desinstalar o perder el dispositivo puede borrar los informes no exportados. Los eventos que no alcancen a sincronizarse no aparecen en el panel.
