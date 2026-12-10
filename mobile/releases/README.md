# APK

`autoinspect-prueba-arm64.apk` es una compilación local para probar el flujo sin conexión en un Android ARM64 (Android 7 o posterior). No está vinculada a Railway y usa una firma de pruebas. **No es el APK de entrega.** La versión firmada por el cliente no se puede instalar encima de esta prueba si usa el mismo identificador; exporta cualquier PDF que quieras conservar antes de desinstalarla.

```sh
sha256sum -c autoinspect-prueba-arm64.sha256
```

Coloca aquí el APK de entrega generado por EAS. No añadas claves de firma. Los APK y sus sumas no se versionan en Git.
