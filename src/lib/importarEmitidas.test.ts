import { describe, expect, it } from 'vitest'
import { analizarImportacion, buscarCliente, calculoImportado, fechaCelda, leerListadoFacturas, normalizarNombre, separarNombreNif, type Celda } from './importarEmitidas'
import type { FacturaEmitida, Tercero } from './tipos'

// Listado inventado con la misma forma que el «Listado de facturas por cliente».
const n = null
const encabezado: Celda[][] = [
  [n, n, n, n, 'EMPRESA DE PRUEBA'],
  [n, n, n, n, 'Calle Falsa, 1'],
  [n, n, n, n, 'CIF/DNI: 00000000T'],
  [],
  ['Serie: Todas'],
  ['Estado: Todos'],
  ['Fechas: Desde el "01/01/2026" hasta el "31/12/2026"'],
  [],
]
const filas: Celda[][] = [
  ...encabezado,
  ['Código', n, 'Fecha', 'Referencia', n, 'Imp.base', 'IVA', n, 'I.R.P.F.', 'Importe'],
  ['Serie Estandar - Estado stándar'],
  ['ACME CONSTRUCCIONES, S.L.     B12345674'],
  ['C/ MAYOR, 1    08700-IGUALADA    '],
  [],
  ['26/000001', n, 46031, 'Obra A', n, 1000, 210, n, 0, 1210],
  ['26/000005', n, 46100, n, n, 442.9752, 93.0248, n, 0, 536],
  [],
  [n, n, n, n, n, 1442.9752, 303.0248, n, 0, 1746],
  [],
  ['Serie Estandar - Estado stándar'],
  [],
  ['Listado de facturas por cliente - 31/12/2026', n, n, n, n, n, n, 'Página 1/2'],
  ...encabezado,
  ['LUCÍA     '],
  ['        '],
  [],
  ['26/000002', n, 46040, n, n, 500, 50, n, 0, 550],
  [],
  [n, n, n, n, n, 500, 50, n, 0, 550],
]

describe('leerListadoFacturas', () => {
  const { facturas, avisos } = leerListadoFacturas(filas)

  it('lee las facturas con su cliente, también tras un salto de página', () => {
    expect(avisos).toEqual([])
    expect(facturas.map((f) => [f.numero, f.fecha, f.cliente.nombre, f.cliente.nif])).toEqual([
      ['26/000001', '2026-01-09', 'ACME CONSTRUCCIONES, S.L.', 'B12345674'],
      ['26/000005', '2026-03-19', 'ACME CONSTRUCCIONES, S.L.', 'B12345674'],
      ['26/000002', '2026-01-18', 'LUCÍA', ''],
    ])
    expect(facturas[0]).toMatchObject({ referencia: 'Obra A', base: 1000, iva: 210, total: 1210, cliente: { domicilio: 'C/ MAYOR, 1, 08700-IGUALADA' } })
  })

  it('avisa si un subtotal no cuadra y rechaza otros formatos', () => {
    const mal = filas.map((f) => (f[5] === 1442.9752 ? [n, n, n, n, n, 1, 1, n, 0, 99] : f))
    expect(leerListadoFacturas(mal).avisos[0]).toMatch(/subtotal de «ACME/)
    expect(() => leerListadoFacturas([['Nombre', 'Total']])).toThrow(/Listado de facturas por cliente/)
  })
})

describe('utilidades', () => {
  it('fechas de Excel, Date y texto', () => {
    expect(fechaCelda(46031)).toBe('2026-01-09')
    expect(fechaCelda('5/3/2026')).toBe('2026-03-05')
    expect(fechaCelda(new Date(2026, 1, 9))).toBe('2026-02-09')
    expect(fechaCelda('hola')).toBeNull()
  })
  it('separa nombre y NIF', () => {
    expect(separarNombreNif('PEREZ GARCIA     12345678Z')).toEqual({ nombre: 'PEREZ GARCIA', nif: '12345678Z' })
    expect(separarNombreNif('BOUTIQUE, S.L.     ')).toEqual({ nombre: 'BOUTIQUE, S.L.', nif: '' })
  })
  it('normaliza nombres', () => {
    expect(normalizarNombre('Acme Construcciones, S.L.')).toBe(normalizarNombre('ACME CONSTRUCCIONES SL'))
    expect(normalizarNombre('Lucía')).toBe('LUCIA')
  })
})

describe('calculoImportado', () => {
  it('respeta el total del Excel ajustando la cuota por redondeo', () => {
    const r = calculoImportado({ base: 442.9752, iva: 93.0248, irpf: 0, total: 536 })
    expect(r).toMatchObject({ ivaPct: 21, calculo: { baseCent: 44298, cuotaIvaCent: 9302, totalCent: 53600 } })
  })
  it('detecta el tipo de IVA y la retención', () => {
    expect(calculoImportado({ base: 1311, iva: 131.1, irpf: 0, total: 1442.1 })).toMatchObject({ ivaPct: 10 })
    expect(calculoImportado({ base: 1000, iva: 210, irpf: 150, total: 1060 })).toMatchObject({ calculo: { irpfPct: 15, retencionCent: 15000, totalCent: 106000 } })
  })
  it('rechaza importes que no cuadran o bases negativas', () => {
    expect(calculoImportado({ base: 1000, iva: 333, irpf: 0, total: 1333 })).toHaveProperty('error')
    expect(calculoImportado({ base: 1000, iva: 210, irpf: 0, total: 1500 })).toHaveProperty('error')
    expect(calculoImportado({ base: -100, iva: -21, irpf: 0, total: -121 })).toHaveProperty('error')
  })
})

const cliente = (id: string, nombre: string, nif = ''): Tercero => ({
  id, tipo: 'cliente', nombre, nif, email: '', domicilio: '', cuenta: `430000${id.slice(-1)}`, categoriaPorDefectoId: null, activo: true,
})
const emitida = (p: Partial<FacturaEmitida>): FacturaEmitida =>
  ({ id: 'e', ejercicio: 2026, numero: 'F2026-0001', secuencia: 1, fecha: '2026-01-08', terceroId: 'c1', terceroNombre: 'Acme', terceroNif: '', terceroCuenta: '4300001', lineas: [], bases: [], baseCent: 0, cuotaIvaCent: 0, irpfPct: 0, retencionCent: 0, totalCent: 0, cuentaIngreso: '705', asientoId: 'a', estado: 'pendiente', cobro: null, ...p }) as FacturaEmitida

describe('buscarCliente', () => {
  const clientes = [cliente('c1', 'Acme Construcciones SL', 'B12345674'), cliente('c2', 'Lucía'), cliente('c3', 'Pepe')]
  it('por NIF, y si no hay NIF por nombre', () => {
    expect(buscarCliente({ nombre: 'OTRO NOMBRE', nif: 'B12345674', domicilio: '' }, clientes)?.id).toBe('c1')
    expect(buscarCliente({ nombre: 'LUCIA', nif: '', domicilio: '' }, clientes)?.id).toBe('c2')
    expect(buscarCliente({ nombre: 'Desconocido', nif: '', domicilio: '' }, clientes)).toBeNull()
  })
})

describe('analizarImportacion', () => {
  const { facturas } = leerListadoFacturas(filas)
  const clientes = [cliente('c1', 'Acme Construcciones SL', 'B12345674')]

  it('todo nuevo si no hay facturas registradas', () => {
    const r = analizarImportacion(facturas, { anio: 2026, existentes: [], clientes })
    expect(r.map((x) => x.estado)).toEqual(['nueva', 'nueva', 'nueva'])
    expect(r[0].tercero?.id).toBe('c1')
    expect(r[2].tercero).toBeNull() // LUCÍA: se creará
  })

  it('repetida por número o por cliente + fecha + total; posible si solo coincide el importe', () => {
    const existentes = [
      emitida({ numero: '26/000002', fecha: '2026-01-17', terceroId: 'otro', terceroNombre: 'Lucía' }),
      emitida({ numero: 'F2026-0003', fecha: '2026-01-09', totalCent: 121000 }),
      emitida({ numero: 'F2026-0007', fecha: '2026-06-01', totalCent: 53600 }),
    ]
    const r = analizarImportacion(facturas, { anio: 2026, existentes, clientes })
    expect(r.map((x) => x.estado)).toEqual(['repetida', 'posible', 'repetida'])
    expect(r[0].motivo).toMatch(/F2026-0003/)
    expect(r[1].motivo).toMatch(/mismo importe/)
    expect(r[2].motivo).toMatch(/Ya existe la factura 26\/000002/)
  })

  it('números repetidos dentro del Excel y facturas de otro ejercicio', () => {
    const dobles = [facturas[0], { ...facturas[0], fila: 99 }, { ...facturas[2], numero: '25/000009', fecha: '2025-12-30' }]
    const r = analizarImportacion(dobles, { anio: 2026, existentes: [], clientes })
    expect(r.map((x) => x.estado)).toEqual(['nueva', 'repetida', 'error'])
  })

  it('la asignación manual de cliente manda sobre la automática', () => {
    const r = analizarImportacion(facturas, { anio: 2026, existentes: [], clientes, asignacion: new Map([['nif:B12345674', null]]) })
    expect(r[0].tercero).toBeNull()
  })
})
