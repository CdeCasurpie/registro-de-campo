# APK

`autoinspect-prueba-arm64.apk` es una compilación local para probar el flujo sin conexión en un Android ARM64 (Android 7 o posterior). No está vinculada a Railway y usa una firma de pruebas. **No es el APK de entrega.** La versión firmada por el cliente no se puede instalar encima de esta prueba si usa el mismo identificador; exporta cualquier PDF que quieras conservar antes de desinstalarla.

`benjior-reportes-arm64.apk` (BenjiOr Reportes 1.1.15) usa el servidor HTTPS de `mobile/.env.example`. Es un APK de prueba ARM64, con la misma firma e identificador de la versión anterior. Con el teléfono conectado por USB, desde esta carpeta:

```sh
sha256sum -c benjior-reportes-arm64.sha256
adb install -r benjior-reportes-arm64.apk
adb shell am start -n com.autoinspect.reportes/.MainActivity
```

En el panel web, genera un código en **Vinculaciones** y pégalo en **Vincular dispositivo** en el teléfono. Solo se descargan los catálogos y se suben eventos; los informes, las fotos y los PDF quedan en el teléfono.

Para revisar el diseño nuevo, genera un PDF: comprueba la tabla de datos, el pie debajo de cada foto y el texto a su izquierda. Prueba el campo **Observaciones generales** con texto (debe aparecer después de las fotos y antes de Penalidades) y luego vacío (no debe aparecer). Los PDF ya guardados no cambian al actualizar.

Para probar el correo, configura dos direcciones de prueba en **Contratas → Correos**. En el APK vinculado, abre un informe de una contrata elegida del catálogo. Ve a **Compartir por correo**, desmarca una dirección y pulsa **Abrir correo**. Si tienes Gmail y Outlook instalados, deben aparecer ambos; prueba en cada cliente el destinatario elegido, asunto, firma y PDF adjunto. Cancelar el selector debe devolverte a la lista de destinatarios sin perder la selección. Verifica que **Compartir general** siga abriendo el menú de Android.

Si generas otro APK local con Gradle y cambias el dominio, fuerza `:app:createBundleReleaseJsAndAssets --rerun` antes o durante `:app:assembleRelease`. Gradle puede reutilizar el bundle anterior aunque cambie `EXPO_PUBLIC_API_URL`.

Coloca aquí el APK de entrega generado por EAS. No añadas claves de firma. Los APK y sus sumas no se versionan en Git.
