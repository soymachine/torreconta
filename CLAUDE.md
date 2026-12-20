# TorreConta: notas para Claude

## Versión de la aplicación

La versión está en `package.json` (y en `package-lock.json`). Se muestra en el menú lateral y en el pie de los PDF.

**En cada commit hay que subir la versión** y anotar el cambio en `CHANGELOG.md`, siguiendo versionado semántico (MAYOR.MENOR.PARCHE):

- **PARCHE** (1.0.x): correcciones de errores, retoques de textos o de diseño y cambios internos sin función nueva.
- **MENOR** (1.x.0): funciones nuevas o mejoras visibles para el usuario que no rompen nada (al subirla, el parche vuelve a 0).
- **MAYOR** (x.0.0): cambios que rompen la compatibilidad, como cambios en los datos guardados que obliguen a migrarlos o un rediseño completo (al subirla, menor y parche vuelven a 0).

Para cambiarla en los dos ficheros a la vez, sin crear commit ni etiqueta:

```bash
npm version <nueva-versión> --no-git-tag-version
```
