# Registro de cambios

Versionado semántico: ver `CLAUDE.md`.

## 1.1.0

- Facturas emitidas: importar desde Excel el «Listado de facturas por cliente» de otro programa. Antes de guardar, un resumen marca cada factura como nueva, posible repetida o repetida (mismo número, o mismo cliente, fecha e importe); las repetidas no se importan. Las facturas conservan su número original, no alteran la numeración de TorreConta y los clientes que faltan se crean solos.

## 1.0.1

- Número de versión visible en el menú lateral y en el pie de los PDF.
- Facturas recibidas: opción «Ya pagada» al registrarlas, para pagos contabilizados antes de recibir la factura (no genera asiento de pago).
- Facturas emitidas y recibidas: exportar a PDF por franja de fechas.
- Libro mayor: exportar a PDF.
