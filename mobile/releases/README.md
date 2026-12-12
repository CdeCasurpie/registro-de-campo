# APK

`autoinspect-prueba-arm64.apk` es una compilación local para probar el flujo sin conexión en un Android ARM64 (Android 7 o posterior). No está vinculada a Railway y usa una firma de pruebas. **No es el APK de entrega.** La versión firmada por el cliente no se puede instalar encima de esta prueba si usa el mismo identificador; exporta cualquier PDF que quieras conservar antes de desinstalarla.

`generador-de-informes-arm64.apk` (1.1.11) usa el servidor HTTPS de `mobile/.env.example`. Es un APK de prueba ARM64, con la misma firma e identificador que los APK de prueba de AutoInspect. Con el teléfono conectado por USB, desde esta carpeta:

```sh
sha256sum -c generador-de-informes-arm64.sha256
adb install -r generador-de-informes-arm64.apk
adb shell am start -n com.autoinspect.reportes/.MainActivity
```

En el panel web, genera un código en **Vinculaciones** y pégalo en **Vincular dispositivo** en el teléfono. Solo se descargan los catálogos y se suben eventos; los informes, las fotos y los PDF quedan en el teléfono.

Si generas otro APK local con Gradle y cambias el dominio, fuerza `:app:createBundleReleaseJsAndAssets --rerun` antes o durante `:app:assembleRelease`. Gradle puede reutilizar el bundle anterior aunque cambie `EXPO_PUBLIC_API_URL`.

Coloca aquí el APK de entrega generado por EAS. No añadas claves de firma. Los APK y sus sumas no se versionan en Git.
