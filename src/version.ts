/** Versión de la aplicación (package.json). En los tests no se define y vale «dev». */
export const VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
