/**
 * Importación de facturas emitidas desde el «Listado de facturas por cliente»
 * de otro programa (exportado a Excel). Aquí solo hay lógica pura: leer las
 * filas de la hoja, agrupar por cliente y decidir qué facturas son nuevas,
 * cuáles están repetidas y cuáles conviene revisar.
 */
import { calcularFactura, TIPOS_IRPF, TIPOS_IVA, type CalculoFactura } from './contabilizacion'
import { formatEuros } from './money'
import { isValidNif, normalizeNif } from './nif'
import type { FacturaEmitida, Tercero } from './tipos'

export type Celda = string | number | boolean | Date | null | undefined

/** Una factura tal como viene en el listado. Importes en euros, como en el Excel. */
export interface FacturaListado {
  fila: number // fila de la hoja (1 = primera), para localizarla
  numero: string
  fecha: string // AAAA-MM-DD
  referencia: string
  base: number
  iva: number
  irpf: number
  total: number
  cliente: { nombre: string; nif: string; domicilio: string }
}

export interface ResultadoLectura {
  facturas: FacturaListado[]
  avisos: string[]
}

const texto = (c: Celda) => (typeof c === 'string' ? c.trim() : '')
const numero = (c: Celda) => (typeof c === 'number' && Number.isFinite(c) ? c : null)
const pad = (n: number) => String(n).padStart(2, '0')

/** Fecha de una celda: número de serie de Excel, objeto Date o texto dd/mm/aaaa. */
export function fechaCelda(c: Celda): string | null {
  if (c instanceof Date && !Number.isNaN(c.getTime())) return `${c.getFullYear()}-${pad(c.getMonth() + 1)}-${pad(c.getDate())}`
  if (typeof c === 'number' && c > 0 && c < 2958466) {
    // Días desde el 30/12/1899 (Excel, sistema 1900).
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(c) * 86400000)
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(texto(c))
  if (m) {
    const anio = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
    return `${anio}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`
  }
  return null
}

/** «NOMBRE     NIF»: el nombre y el NIF van separados por varios espacios; el NIF puede faltar. */
export function separarNombreNif(linea: string): { nombre: string; nif: string } {
  const partes = linea.trim().split(/\s{3,}/)
  if (partes.length > 1) {
    const ultima = partes[partes.length - 1]
    if (/^[A-Z0-9]{8,10}$/i.test(normalizeNif(ultima)) && /\d/.test(ultima))
      return { nombre: partes.slice(0, -1).join(' ').trim(), nif: normalizeNif(ultima) }
  }
  return { nombre: partes.join(' ').trim(), nif: '' }
}

const domicilio = (linea: string) =>
  linea
    .split(/\s{3,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .join(', ')
    .slice(0, 300)

const COLUMNAS = { numero: 'código', fecha: 'fecha', referencia: 'referencia', base: 'imp.base', iva: 'iva', irpf: 'i.r.p.f.', total: 'importe' } as const

/** Filas del encabezado de cada página, que se repite y hay que saltarse. */
const ES_ENCABEZADO = /^(serie: |estado: |clientes: |fechas: |listado de facturas)/i
const ES_SERIE = /^serie .+ - estado /i

/**
 * Lee las filas de la hoja (como las da SheetJS con `header: 1`). El listado
 * tiene, por cada cliente, una línea «Serie … - Estado …», otra con nombre y
 * NIF, otra con el domicilio, sus facturas y una fila de subtotales. Cada
 * página repite el encabezado de la empresa, a veces en mitad de un cliente.
 */
export function leerListadoFacturas(filas: readonly (readonly Celda[])[]): ResultadoLectura {
  const avisos: string[] = []
  const filaCab = filas.findIndex((f) => f.some((c) => texto(c).toLowerCase() === COLUMNAS.numero))
  if (filaCab < 0) throw new Error('No parece un «Listado de facturas por cliente»: falta la fila de títulos (Código, Fecha, Imp.base, IVA…).')
  const cab = filas[filaCab].map((c) => texto(c).toLowerCase())
  const col = Object.fromEntries(Object.entries(COLUMNAS).map(([k, t]) => [k, cab.indexOf(t)])) as Record<keyof typeof COLUMNAS, number>
  const faltan = (['numero', 'fecha', 'base', 'iva', 'total'] as const).filter((k) => col[k] < 0)
  if (faltan.length) throw new Error(`Faltan columnas en el listado: ${faltan.map((k) => COLUMNAS[k]).join(', ')}.`)

  // Textos del bloque de la empresa (sobre la fila de títulos): se repiten en cada página.
  const empresa = new Set(filas.slice(0, filaCab).flatMap((f) => f.map(texto).filter(Boolean)))
  const esEncabezado = (f: readonly Celda[]) => {
    const t = f.map(texto).filter(Boolean)
    return t.length > 0 && f.every((c) => numero(c) === null) && t.every((x) => empresa.has(x) || ES_ENCABEZADO.test(x) || /^página \d+/i.test(x))
  }

  const facturas: FacturaListado[] = []
  let cliente: FacturaListado['cliente'] | null = null
  let espera: 'nombre' | 'domicilio' | null = null
  let delCliente: FacturaListado[] = []

  const cerrarCliente = (subtotal: number | null, fila: number) => {
    if (subtotal === null || !cliente || delCliente.length === 0) return
    const suma = delCliente.reduce((s, f) => s + f.total, 0)
    if (Math.abs(suma - subtotal) > 0.015)
      avisos.push(`Fila ${fila}: el subtotal de «${cliente.nombre}» (${subtotal.toFixed(2)} €) no coincide con la suma de sus facturas (${suma.toFixed(2)} €).`)
    delCliente = []
  }

  for (let i = filaCab + 1; i < filas.length; i++) {
    const f = filas[i]
    const primera = texto(f[col.numero])
    const textos = f.map(texto).filter(Boolean)
    const numeros = f.filter((c) => numero(c) !== null)
    if (textos.length === 0 && numeros.length === 0) continue
    if (esEncabezado(f)) continue
    if (ES_SERIE.test(primera)) {
      cliente = null
      delCliente = []
      espera = 'nombre'
      continue
    }
    if (espera === 'nombre' && numeros.length === 0) {
      const { nombre, nif } = separarNombreNif(textos.join(' '))
      cliente = { nombre, nif, domicilio: '' }
      espera = 'domicilio'
      continue
    }
    if (espera === 'domicilio' && numeros.length === 0) {
      if (cliente) cliente.domicilio = domicilio(textos.join('   '))
      espera = null
      continue
    }
    const fecha = fechaCelda(f[col.fecha])
    const total = numero(f[col.total])
    if (primera && fecha && total !== null) {
      if (!cliente || !cliente.nombre) {
        avisos.push(`Fila ${i + 1}: la factura ${primera} no tiene cliente y no se importará.`)
        continue
      }
      espera = null
      const fac: FacturaListado = {
        fila: i + 1,
        numero: primera,
        fecha,
        referencia: col.referencia >= 0 ? texto(f[col.referencia]) : '',
        base: numero(f[col.base]) ?? 0,
        iva: numero(f[col.iva]) ?? 0,
        irpf: col.irpf >= 0 ? numero(f[col.irpf]) ?? 0 : 0,
        total,
        cliente: { ...cliente },
      }
      facturas.push(fac)
      delCliente.push(fac)
      continue
    }
    if (!primera && total !== null) {
      cerrarCliente(total, i + 1)
      continue
    }
    avisos.push(`Fila ${i + 1}: no se ha entendido («${textos.join(' ').slice(0, 60)}») y se ha ignorado.`)
  }
  if (facturas.length === 0) avisos.push('No se ha encontrado ninguna factura en el archivo.')
  return { facturas, avisos }
}

/* ───────────────────────────── Importes ───────────────────────────── */

const cent = (euros: number) => Math.round(euros * 100)

/** Tipo de IVA (o de IRPF) que mejor explica la cuota, si alguno cuadra al céntimo (±2). */
function tipoQueCuadra(baseCent: number, cuotaCent: number, tipos: readonly number[]): number | null {
  let mejor: { t: number; d: number } | null = null
  for (const t of tipos) {
    const d = Math.abs(Math.round((baseCent * t) / 100) - cuotaCent)
    if (!mejor || d < mejor.d) mejor = { t, d }
  }
  return mejor && mejor.d <= 2 ? mejor.t : null
}

/**
 * Importes de la factura en el formato de TorreConta (una línea con la base).
 * Se respeta el total del Excel, que es lo que se cobró al cliente: si la
 * cuota calculada difiere en 1 o 2 céntimos por redondeos, se ajusta la cuota.
 */
export function calculoImportado(f: Pick<FacturaListado, 'base' | 'iva' | 'irpf' | 'total'>): { calculo: CalculoFactura; ivaPct: number } | { error: string } {
  const baseCent = cent(f.base)
  const ivaCent = cent(f.iva)
  const irpfCent = cent(f.irpf)
  const totalCent = cent(f.total)
  if (baseCent <= 0) return { error: 'La base imponible no es positiva (¿rectificativa?): regístrala a mano.' }
  const ivaPct = tipoQueCuadra(baseCent, ivaCent, TIPOS_IVA)
  if (ivaPct === null) return { error: `El IVA (${f.iva.toFixed(2)} €) no corresponde a ningún tipo (${TIPOS_IVA.join(', ')} %).` }
  const irpfPct = irpfCent ? tipoQueCuadra(baseCent, irpfCent, TIPOS_IRPF) : 0
  if (irpfPct === null) return { error: `La retención (${f.irpf.toFixed(2)} €) no corresponde a ningún tipo de IRPF (${TIPOS_IRPF.join(', ')} %).` }
  const c = calcularFactura([{ concepto: '', cantidad: 1, precioCent: baseCent, ivaPct }], irpfPct)
  const ajuste = totalCent - c.totalCent
  if (Math.abs(ajuste) > 2)
    return { error: `Los importes no cuadran: base + IVA − IRPF = ${((c.totalCent) / 100).toFixed(2)} € y el total es ${f.total.toFixed(2)} €.` }
  const bases = c.bases.map((b, i) => (i === 0 ? { ...b, cuotaCent: b.cuotaCent + ajuste } : b))
  return { calculo: { ...c, bases, cuotaIvaCent: c.cuotaIvaCent + ajuste, totalCent }, ivaPct }
}

/* ─────────────────────────── Clientes y repetidas ─────────────────────────── */

/** Nombre comparable: sin tildes, mayúsculas, sin signos y con «S.L.» → «SL». */
export function normalizarNombre(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\bS\.?\s?L\.?(?=\s|$)/g, 'SL')
    .replace(/\bS\.?\s?A\.?(?=\s|$)/g, 'SA')
    .replace(/[^A-Z0-9Ñ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const normalizarNumero = (s: string) => s.trim().toUpperCase().replace(/\s+/g, '')

/** Cliente existente que corresponde al del Excel: primero por NIF, luego por nombre exacto. */
export function buscarCliente(c: FacturaListado['cliente'], clientes: readonly Tercero[]): Tercero | null {
  if (c.nif) {
    const porNif = clientes.find((t) => t.nif && normalizeNif(t.nif) === c.nif)
    if (porNif) return porNif
  }
  const nombre = normalizarNombre(c.nombre)
  const porNombre = clientes.filter((t) => normalizarNombre(t.nombre) === nombre && (!c.nif || !t.nif))
  return porNombre.length === 1 ? porNombre[0] : null
}

/** Clave para agrupar las facturas del mismo cliente del Excel. */
export const claveCliente = (c: FacturaListado['cliente']) => (c.nif ? `nif:${c.nif}` : `nom:${normalizarNombre(c.nombre)}`)

export type EstadoImportacion = 'nueva' | 'posible' | 'repetida' | 'error'

export interface FilaImportacion {
  factura: FacturaListado
  estado: EstadoImportacion
  /** Por qué está repetida, es dudosa o no se puede importar. */
  motivo: string
  claveCliente: string
  /** Cliente de TorreConta al que se asigna (null: se creará). */
  tercero: Tercero | null
  calculo: CalculoFactura | null
  ivaPct: number
}

const euros = (c: number) => formatEuros(c).replace(/[\u00a0\u202f]/g, ' ')
const fechaEs = (iso: string) => iso.split('-').reverse().join('/')

/**
 * Clasifica cada factura del listado comparándola con las ya registradas:
 * - repetida: mismo número, o mismo cliente, fecha e importe total (no se importa);
 * - posible: coincide el importe con otra del mismo cliente o del mismo día, o el
 *   cliente y el día con distinto importe (se deja a criterio del usuario);
 * - error: fuera del ejercicio o importes que no cuadran;
 * - nueva: todo lo demás.
 * `asignacion` permite fijar a mano el cliente de TorreConta de cada cliente del Excel.
 */
export function analizarImportacion(
  facturas: readonly FacturaListado[],
  ctx: { anio: number; existentes: readonly FacturaEmitida[]; clientes: readonly Tercero[]; asignacion?: ReadonlyMap<string, string | null> },
): FilaImportacion[] {
  const porNumero = new Map(ctx.existentes.map((f) => [normalizarNumero(f.numero), f]))
  const porId = new Map(ctx.clientes.map((t) => [t.id, t]))
  const vistos = new Map<string, number>()

  return facturas.map((f): FilaImportacion => {
    const clave = claveCliente(f.cliente)
    const asignado = ctx.asignacion?.has(clave) ? ctx.asignacion.get(clave) : undefined
    const tercero = asignado === undefined ? buscarCliente(f.cliente, ctx.clientes) : asignado === null ? null : porId.get(asignado) ?? null
    const base = { factura: f, claveCliente: clave, tercero, calculo: null, ivaPct: 0 }

    const num = normalizarNumero(f.numero)
    const enExcel = vistos.get(num)
    vistos.set(num, f.fila)
    if (enExcel !== undefined) return { ...base, estado: 'repetida', motivo: `El número ${f.numero} ya aparece antes en el Excel (fila ${enExcel}).` }
    const mismoNumero = porNumero.get(num)
    if (mismoNumero) return { ...base, estado: 'repetida', motivo: `Ya existe la factura ${mismoNumero.numero} (${mismoNumero.terceroNombre}, ${fechaEs(mismoNumero.fecha)}).` }

    if (!f.fecha.startsWith(`${ctx.anio}-`)) return { ...base, estado: 'error', motivo: `Es de otro ejercicio: solo se importan facturas de ${ctx.anio}.` }
    const imp = calculoImportado(f)
    if ('error' in imp) return { ...base, estado: 'error', motivo: imp.error }
    const conImportes = { ...base, calculo: imp.calculo, ivaPct: imp.ivaPct }

    const total = imp.calculo.totalCent
    const delCliente = tercero ? ctx.existentes.filter((e) => e.terceroId === tercero.id) : []
    const exacta = delCliente.find((e) => e.fecha === f.fecha && e.totalCent === total)
    if (exacta) return { ...conImportes, estado: 'repetida', motivo: `Ya está registrada como ${exacta.numero}: mismo cliente, fecha e importe (${euros(total)}).` }

    const parecidas = [
      ...delCliente.filter((e) => e.totalCent === total).map((e) => `${e.numero} del mismo cliente y mismo importe (${fechaEs(e.fecha)})`),
      ...delCliente.filter((e) => e.fecha === f.fecha).map((e) => `${e.numero} del mismo cliente y mismo día (${euros(e.totalCent)})`),
      ...ctx.existentes
        .filter((e) => e.terceroId !== tercero?.id && e.fecha === f.fecha && e.totalCent === total)
        .map((e) => `${e.numero} de ${e.terceroNombre}, mismo día e importe`),
    ]
    if (parecidas.length) return { ...conImportes, estado: 'posible', motivo: `Se parece a ${parecidas.slice(0, 2).join('; ')}.` }
    return { ...conImportes, estado: 'nueva', motivo: '' }
  })
}

/** NIF del Excel apto para guardarlo en el cliente (vacío si no es válido). */
export const nifValido = (nif: string) => (nif && isValidNif(nif) ? nif : '')

/** Secuencia numérica del número original («26/000049» → 49), para ordenar. */
export function secuenciaDe(numero: string): number {
  const m = /(\d+)\D*$/.exec(numero)
  const n = m ? Number(m[1]) : 0
  return n > 0 ? Math.min(n, 999999) : 1
}
