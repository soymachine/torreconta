/**
 * Facturas emitidas y recibidas. Cada operación escribe en una sola
 * transacción la factura, su asiento y los contadores del ejercicio, para que
 * la contabilidad nunca quede a medias.
 */
import { getDoc, getDocs, query, runTransaction, where, writeBatch, type DocumentReference, type Transaction } from 'firebase/firestore'
import { sinPagoRegistrado } from '../lib/vencimientos'
import { db } from '../firebase'
import { aAsientoData, validarAsiento, type BorradorAsiento, type OrigenAsiento } from '../lib/asientos'
import {
  asientoCobro,
  asientoFacturaEmitida,
  asientoFacturaRecibida,
  asientoPago,
  calcularFactura,
  type LineaFactura,
} from '../lib/contabilizacion'
import { resolverCuentaGasto, type Cuenta } from '../lib/cuentas'
import type { Categoria, Ejercicio, FacturaEmitida, FacturaRecibida, Tercero } from '../lib/tipos'
import { planRenumeracion, renumerarTexto, validarRenumeracion } from '../lib/numeracion'
import { nifValido, secuenciaDe, type FilaImportacion } from '../lib/importarEmitidas'
import { leerEjercicioAbierto } from './ejercicios'
import { crearTercero } from './terceros'
import { asientoRef, asientosCol, ejercicioRef, emitidaRef, emitidasCol, nuevoId, recibidaRef, recibidasCol } from './paths'

function comprobar(b: BorradorAsiento, cuentas: readonly Cuenta[], anio: number) {
  const errores = validarAsiento(b, cuentas, anio)
  if (errores.length) throw new Error(errores.join(' '))
}

/** Campos del asiento que cambian al regenerarlo (el número se conserva). */
function camposAsiento(b: BorradorAsiento) {
  const { ejercicio: _e, numero: _n, origen: _o, origenId: _i, ...resto } = aAsientoData(b, {
    ejercicio: 0,
    numero: 0,
    origen: 'manual',
    origenId: null,
  })
  return resto
}

async function crearAsientoEnTx(
  tx: Transaction,
  eid: string,
  anio: number,
  contadorActual: number,
  b: BorradorAsiento,
  origen: OrigenAsiento,
  origenId: string,
): Promise<DocumentReference> {
  const ref = nuevoId(asientosCol(eid))
  tx.set(ref, aAsientoData(b, { ejercicio: anio, numero: contadorActual + 1, origen, origenId }))
  return ref
}

const datosTercero = (t: Tercero) => ({
  terceroId: t.id,
  terceroNombre: t.nombre,
  terceroNif: t.nif,
  terceroCuenta: t.cuenta,
})

const anioDe = (fecha: string) => Number(fecha.slice(0, 4))

export function numeroFactura(serie: string, anio: number, secuencia: number) {
  return `${serie}${anio}-${String(secuencia).padStart(4, '0')}`
}

/* ───────────────────────────── Emitidas ───────────────────────────── */

export interface EntradaFacturaEmitida {
  fecha: string
  tercero: Tercero
  lineas: LineaFactura[]
  irpfPct: number
  cuentaIngreso: string
}

export async function guardarFacturaEmitida(
  eid: string,
  ctx: { serie: string; anio: number; cuentas: readonly Cuenta[] },
  e: EntradaFacturaEmitida,
  existente?: FacturaEmitida,
): Promise<string> {
  if (e.lineas.length === 0) throw new Error('La factura no tiene líneas.')
  const anio = existente?.ejercicio ?? ctx.anio
  if (anioDe(e.fecha) !== anio) throw new Error(`La fecha debe pertenecer al ejercicio ${anio}.`)
  if (existente && existente.estado !== 'pendiente') throw new Error('Deshaz el cobro antes de modificar la factura.')
  const calculo = calcularFactura(e.lineas, e.irpfPct)
  if (calculo.totalCent === 0 && calculo.baseCent === 0) throw new Error('La factura no tiene importe.')

  return runTransaction(db, async (tx) => {
    const ej = await leerEjercicioAbierto(tx, eid, anio)
    const secuencia = existente?.secuencia ?? (ej.contadorFacturas ?? 0) + 1
    const numero = existente?.numero ?? numeroFactura(ctx.serie, anio, secuencia)
    const borrador = asientoFacturaEmitida({
      fecha: e.fecha,
      numero,
      terceroNombre: e.tercero.nombre,
      terceroCuenta: e.tercero.cuenta,
      cuentaIngreso: e.cuentaIngreso,
      calculo,
    })
    comprobar(borrador, ctx.cuentas, anio)

    const facturaRef = existente ? emitidaRef(eid, existente.id) : nuevoId(emitidasCol(eid))
    let asientoId = existente?.asientoId
    if (existente) {
      tx.update(asientoRef(eid, existente.asientoId), camposAsiento(borrador))
    } else {
      const ref = await crearAsientoEnTx(tx, eid, anio, ej.contadorAsientos, borrador, 'factura-emitida', facturaRef.id)
      asientoId = ref.id
      tx.update(ejercicioRef(eid, anio), { contadorAsientos: ej.contadorAsientos + 1, contadorFacturas: secuencia })
    }
    const factura: Omit<FacturaEmitida, 'id'> = {
      ejercicio: anio,
      numero,
      secuencia,
      fecha: e.fecha,
      ...datosTercero(e.tercero),
      lineas: e.lineas,
      ...calculo,
      cuentaIngreso: e.cuentaIngreso,
      asientoId: asientoId!,
      estado: 'pendiente',
      cobro: null,
    }
    tx.set(facturaRef, factura)
    return facturaRef.id
  })
}

/**
 * Solo se puede borrar la última factura de la serie, para no dejar huecos.
 * Las importadas no son de la serie: se pueden borrar siempre.
 */
export async function borrarFacturaEmitida(eid: string, f: FacturaEmitida) {
  if (f.estado !== 'pendiente') throw new Error('Deshaz el cobro antes de borrar la factura.')
  if (f.importada) {
    await runTransaction(db, async (tx) => {
      await leerEjercicioAbierto(tx, eid, f.ejercicio)
      tx.delete(asientoRef(eid, f.asientoId))
      tx.delete(emitidaRef(eid, f.id))
    })
    return
  }
  await runTransaction(db, async (tx) => {
    const ej = await leerEjercicioAbierto(tx, eid, f.ejercicio)
    if (f.secuencia !== ej.contadorFacturas)
      throw new Error('Solo se puede borrar la última factura emitida. Para anular otra, emite una rectificativa.')
    tx.delete(asientoRef(eid, f.asientoId))
    tx.delete(emitidaRef(eid, f.id))
    tx.update(ejercicioRef(eid, f.ejercicio), { contadorFacturas: f.secuencia - 1 })
  })
}

/**
 * Renumera todas las facturas emitidas del ejercicio de forma consecutiva desde
 * `inicio`, conservando su orden, y actualiza el concepto de sus asientos (el de
 * la factura y el del cobro, si su ejercicio sigue abierto). Sin facturas,
 * solo fija el número de la primera.
 */
export async function renumerarFacturasEmitidas(eid: string, anio: number, inicio: number) {
  const ej = await getDoc(ejercicioRef(eid, anio))
  if ((ej.data() as Ejercicio | undefined)?.estado !== 'abierto') throw new Error(`El ejercicio ${anio} no está abierto.`)
  const snap = await getDocs(query(emitidasCol(eid), where('ejercicio', '==', anio)))
  // Las importadas conservan su número original: no se renumeran.
  const facturas = snap.docs.map((d) => ({ ...(d.data() as Omit<FacturaEmitida, 'id'>), id: d.id })).filter((f) => !f.importada)
  const primera = facturas.length ? Math.min(...facturas.map((f) => f.secuencia)) : undefined
  const error = validarRenumeracion(inicio, facturas.length, primera)
  if (error) throw new Error(error)
  const { cambios, ultima } = planRenumeracion(facturas, inicio)
  const porId = new Map(facturas.map((f) => [f.id, f]))

  // Asientos a retocar: el de cada factura y el de su cobro (si su ejercicio está abierto).
  const anios = new Set(facturas.filter((f) => f.cobro).map((f) => Number(f.cobro!.fecha.slice(0, 4))))
  const abiertos = new Set([anio])
  for (const a of anios) {
    if (a === anio) continue
    const e = await getDoc(ejercicioRef(eid, a))
    if ((e.data() as Ejercicio | undefined)?.estado === 'abierto') abiertos.add(a)
  }
  const asientoIds = cambios.flatMap((c) => {
    const f = porId.get(c.id)!
    const ids = [f.asientoId]
    if (f.cobro && abiertos.has(Number(f.cobro.fecha.slice(0, 4)))) ids.push(f.cobro.asientoId)
    return ids.map((id) => ({ id, c }))
  })
  const asientos = await Promise.all(asientoIds.map(async ({ id, c }) => ({ ref: asientoRef(eid, id), snap: await getDoc(asientoRef(eid, id)), c })))

  type Op = (b: ReturnType<typeof writeBatch>) => void
  const ops: Op[] = [
    ...cambios
      .filter((c) => c.numeroNuevo !== c.numeroAntes || porId.get(c.id)!.secuencia !== c.secuencia)
      .map((c): Op => (b) => b.update(emitidaRef(eid, c.id), { numero: c.numeroNuevo, secuencia: c.secuencia })),
    ...asientos
      .filter((a) => a.snap.exists())
      .map((a): Op => (b) => {
        const concepto = a.snap.data()!.concepto as string
        const nuevo = renumerarTexto(concepto, a.c.numeroAntes, a.c.numeroNuevo)
        if (nuevo !== concepto) b.update(a.ref, { concepto: nuevo })
      }),
    (b) => b.update(ejercicioRef(eid, anio), { contadorFacturas: ultima }),
  ]
  for (let i = 0; i < ops.length; i += 450) {
    const b = writeBatch(db)
    ops.slice(i, i + 450).forEach((op) => op(b))
    await b.commit()
  }
  return { renumeradas: cambios.length, ultima }
}

/* ─────────────────────────── Importación ─────────────────────────── */

export interface ResultadoImportacion {
  facturas: number
  clientesCreados: number
}

/**
 * Importa facturas emitidas ya analizadas (ver `analizarImportacion`): crea los
 * clientes que faltan y después registra cada factura con su número original y
 * su asiento, en transacciones de 40 facturas. Si algo falla a mitad, lo ya
 * importado queda guardado y al repetir la importación saldrá como repetido.
 */
export async function importarFacturasEmitidas(
  eid: string,
  ctx: { anio: number; cuentas: readonly Cuenta[]; cuentaIngreso: string },
  filas: readonly FilaImportacion[],
  onProgreso?: (fase: 'clientes' | 'facturas', hechos: number, total: number) => void,
): Promise<ResultadoImportacion> {
  const cuentas = [...ctx.cuentas]
  const clientes = new Map<string, Tercero>()
  for (const f of filas) {
    if (!f.calculo) throw new Error(`La factura ${f.factura.numero} no se puede importar: ${f.motivo}`)
    if (f.tercero) clientes.set(f.claveCliente, f.tercero)
  }
  // 1. Clientes nuevos (uno por cliente del Excel), con su subcuenta 430.
  const porCrear = new Set(filas.filter((f) => !clientes.has(f.claveCliente)).map((f) => f.claveCliente)).size
  let clientesCreados = 0
  if (porCrear) onProgreso?.('clientes', 0, porCrear)
  for (const f of filas) {
    if (clientes.has(f.claveCliente)) continue
    const c = f.factura.cliente
    const t = await crearTercero(
      eid,
      { tipo: 'cliente', nombre: c.nombre.slice(0, 150), nif: nifValido(c.nif), email: '', domicilio: c.domicilio, categoriaPorDefectoId: null },
      cuentas,
    )
    cuentas.push({ codigo: t.cuenta, nombre: t.nombre, naturaleza: 'activo', activa: true })
    clientes.set(f.claveCliente, t)
    clientesCreados++
    onProgreso?.('clientes', clientesCreados, porCrear)
  }

  // 2. Facturas, por orden de fecha y número.
  const orden = [...filas].sort((a, b) => a.factura.fecha.localeCompare(b.factura.fecha) || secuenciaDe(a.factura.numero) - secuenciaDe(b.factura.numero))
  let hechas = 0
  onProgreso?.('facturas', 0, orden.length)
  for (let i = 0; i < orden.length; i += 40) {
    const lote = orden.slice(i, i + 40).map((f) => {
      const tercero = clientes.get(f.claveCliente)!
      const numero = f.factura.numero.trim()
      const calculo = f.calculo!
      const borrador = asientoFacturaEmitida({ fecha: f.factura.fecha, numero, terceroNombre: tercero.nombre, terceroCuenta: tercero.cuenta, cuentaIngreso: ctx.cuentaIngreso, calculo })
      comprobar(borrador, cuentas, ctx.anio)
      const lineas: LineaFactura[] = [{ concepto: f.factura.referencia || `Según factura ${numero}`, cantidad: 1, precioCent: calculo.baseCent, ivaPct: f.ivaPct }]
      return { f, tercero, numero, calculo, borrador, lineas }
    })
    await runTransaction(db, async (tx) => {
      const ej = await leerEjercicioAbierto(tx, eid, ctx.anio)
      let contador = ej.contadorAsientos
      for (const x of lote) {
        const facturaRef = nuevoId(emitidasCol(eid))
        const asiento = await crearAsientoEnTx(tx, eid, ctx.anio, contador, x.borrador, 'factura-emitida', facturaRef.id)
        contador++
        const factura: Omit<FacturaEmitida, 'id'> = {
          ejercicio: ctx.anio,
          numero: x.numero,
          secuencia: secuenciaDe(x.numero),
          fecha: x.f.factura.fecha,
          ...datosTercero(x.tercero),
          lineas: x.lineas,
          ...x.calculo,
          cuentaIngreso: ctx.cuentaIngreso,
          asientoId: asiento.id,
          estado: 'pendiente',
          cobro: null,
          importada: true,
        }
        tx.set(facturaRef, factura)
      }
      tx.update(ejercicioRef(eid, ctx.anio), { contadorAsientos: contador })
    })
    hechas += lote.length
    onProgreso?.('facturas', hechas, orden.length)
  }
  return { facturas: hechas, clientesCreados }
}

/* ───────────────────────────── Recibidas ───────────────────────────── */

export interface EntradaFacturaRecibida {
  fecha: string
  numero: string
  tercero: Tercero
  lineas: LineaFactura[]
  irpfPct: number
  ivaDeducible: boolean
  categoria: Categoria
  /** Subcuenta elegida cuando la cuenta de la categoría tiene subcuentas. */
  cuentaGasto?: string
  /** Fecha de vencimiento del pago (por defecto, la de la factura). */
  vencimiento?: string
  /** Ya pagada antes de registrarla: queda pagada sin generar asiento de pago. */
  pagoPrevio?: boolean
}

function borradorRecibida(
  f: Pick<FacturaRecibida, 'fecha' | 'numero' | 'terceroNombre' | 'terceroCuenta' | 'ivaDeducible'> & { calculo: ReturnType<typeof calcularFactura> },
  cuentaGasto: string,
) {
  return asientoFacturaRecibida({ ...f, cuentaGasto })
}

export async function guardarFacturaRecibida(
  eid: string,
  ctx: { anio: number; cuentas: readonly Cuenta[] },
  e: EntradaFacturaRecibida,
  existente?: FacturaRecibida,
): Promise<string> {
  if (e.lineas.length === 0) throw new Error('La factura no tiene líneas.')
  if (!e.numero.trim()) throw new Error('Indica el número de la factura del proveedor.')
  if (!e.pagoPrevio && e.vencimiento && (!/^\d{4}-\d{2}-\d{2}$/.test(e.vencimiento) || e.vencimiento < e.fecha))
    throw new Error('El vencimiento no puede ser anterior a la fecha de la factura.')
  const anio = existente?.ejercicio ?? ctx.anio
  if (anioDe(e.fecha) !== anio) throw new Error(`La fecha debe pertenecer al ejercicio ${anio}.`)
  if (existente && !sinPagoRegistrado(existente)) throw new Error('Deshaz el pago antes de modificar la factura.')
  const calculo = calcularFactura(e.lineas, e.irpfPct)
  // Si la cuenta de la categoría tiene subcuentas, se contabiliza siempre en una de ellas.
  const cuentaGasto = resolverCuentaGasto(e.categoria.cuentaGasto, ctx.cuentas, e.cuentaGasto)
  const borrador = borradorRecibida(
    {
      fecha: e.fecha,
      numero: e.numero.trim(),
      terceroNombre: e.tercero.nombre,
      terceroCuenta: e.tercero.cuenta,
      ivaDeducible: e.ivaDeducible,
      calculo,
    },
    cuentaGasto,
  )
  comprobar(borrador, ctx.cuentas, anio)

  return runTransaction(db, async (tx) => {
    const ej = await leerEjercicioAbierto(tx, eid, anio)
    const facturaRef = existente ? recibidaRef(eid, existente.id) : nuevoId(recibidasCol(eid))
    let asientoId = existente?.asientoId
    if (existente) {
      tx.update(asientoRef(eid, existente.asientoId), camposAsiento(borrador))
    } else {
      const ref = await crearAsientoEnTx(tx, eid, anio, ej.contadorAsientos, borrador, 'factura-recibida', facturaRef.id)
      asientoId = ref.id
      tx.update(ejercicioRef(eid, anio), { contadorAsientos: ej.contadorAsientos + 1 })
    }
    const factura: Omit<FacturaRecibida, 'id'> = {
      ejercicio: anio,
      numero: e.numero.trim(),
      fecha: e.fecha,
      ...datosTercero(e.tercero),
      lineas: e.lineas,
      ...calculo,
      categoriaId: e.categoria.id,
      cuentaGasto,
      // Si ya estaba pagada, el vencimiento no aplica: se deja en la fecha de la factura.
      vencimiento: (!e.pagoPrevio && e.vencimiento) || e.fecha,
      ivaDeducible: e.ivaDeducible,
      asientoId: asientoId!,
      estado: e.pagoPrevio ? 'pagada' : 'pendiente',
      pago: null,
      pagoPrevio: e.pagoPrevio === true,
    }
    tx.set(facturaRef, factura)
    return facturaRef.id
  })
}

export async function borrarFacturaRecibida(eid: string, f: FacturaRecibida) {
  if (!sinPagoRegistrado(f)) throw new Error('Deshaz el pago antes de borrar la factura.')
  await runTransaction(db, async (tx) => {
    await leerEjercicioAbierto(tx, eid, f.ejercicio)
    tx.delete(asientoRef(eid, f.asientoId))
    tx.delete(recibidaRef(eid, f.id))
  })
}

/**
 * Cambia la categoría de varias facturas recibidas y regenera sus asientos
 * para que el gasto pase a la cuenta 6xx de la nueva categoría.
 */
export async function reasignarCategoria(
  eid: string,
  facturas: readonly FacturaRecibida[],
  categoria: Categoria,
  cuentas: readonly Cuenta[],
  /** Subcuenta elegida si la cuenta de la categoría destino tiene varias. */
  cuentaGasto?: string,
) {
  const pendientes = facturas.filter((f) => f.categoriaId !== categoria.id)
  for (let i = 0; i < pendientes.length; i += 200) {
    const batch = writeBatch(db)
    for (const f of pendientes.slice(i, i + 200)) {
      // Conserva la subcuenta de la factura si sigue siendo válida en la nueva categoría.
      const cuenta = resolverCuentaGasto(categoria.cuentaGasto, cuentas, cuentaGasto ?? f.cuentaGasto)
      const borrador = borradorRecibida({ ...f, calculo: f }, cuenta)
      comprobar(borrador, cuentas, f.ejercicio)
      batch.update(recibidaRef(eid, f.id), { categoriaId: categoria.id, cuentaGasto: cuenta })
      batch.update(asientoRef(eid, f.asientoId), camposAsiento(borrador))
    }
    await batch.commit()
  }
}

/* ─────────────────────────── Cobros y pagos ─────────────────────────── */

export interface DatosTesoreria {
  fecha: string
  cuenta: string // 572 o 570 (o subcuentas)
}

export async function registrarCobro(eid: string, f: FacturaEmitida, t: DatosTesoreria, cuentas: readonly Cuenta[]) {
  const anio = anioDe(t.fecha)
  const borrador = asientoCobro({
    fecha: t.fecha,
    numeroFactura: f.numero,
    terceroNombre: f.terceroNombre,
    terceroCuenta: f.terceroCuenta,
    cuentaTesoreria: t.cuenta,
    importeCent: f.totalCent,
  })
  comprobar(borrador, cuentas, anio)
  if (t.fecha < f.fecha) throw new Error('El cobro no puede ser anterior a la factura.')
  await runTransaction(db, async (tx) => {
    const ej = await leerEjercicioAbierto(tx, eid, anio)
    const actual = await tx.get(emitidaRef(eid, f.id))
    if (actual.data()?.estado !== 'pendiente') throw new Error('La factura ya está cobrada.')
    const ref = await crearAsientoEnTx(tx, eid, anio, ej.contadorAsientos, borrador, 'cobro', f.id)
    tx.update(ejercicioRef(eid, anio), { contadorAsientos: ej.contadorAsientos + 1 })
    tx.update(emitidaRef(eid, f.id), { estado: 'cobrada', cobro: { ...t, asientoId: ref.id } })
  })
}

export async function deshacerCobro(eid: string, f: FacturaEmitida) {
  if (!f.cobro) return
  const cobro = f.cobro
  await runTransaction(db, async (tx) => {
    await leerEjercicioAbierto(tx, eid, anioDe(cobro.fecha))
    tx.delete(asientoRef(eid, cobro.asientoId))
    tx.update(emitidaRef(eid, f.id), { estado: 'pendiente', cobro: null })
  })
}

export async function registrarPago(eid: string, f: FacturaRecibida, t: DatosTesoreria, cuentas: readonly Cuenta[]) {
  const anio = anioDe(t.fecha)
  const borrador = asientoPago({
    fecha: t.fecha,
    numeroFactura: f.numero,
    terceroNombre: f.terceroNombre,
    terceroCuenta: f.terceroCuenta,
    cuentaTesoreria: t.cuenta,
    importeCent: f.totalCent,
  })
  comprobar(borrador, cuentas, anio)
  if (t.fecha < f.fecha) throw new Error('El pago no puede ser anterior a la factura.')
  await runTransaction(db, async (tx) => {
    const ej = await leerEjercicioAbierto(tx, eid, anio)
    const actual = await tx.get(recibidaRef(eid, f.id))
    if (actual.data()?.estado !== 'pendiente') throw new Error('La factura ya está pagada.')
    const ref = await crearAsientoEnTx(tx, eid, anio, ej.contadorAsientos, borrador, 'pago', f.id)
    tx.update(ejercicioRef(eid, anio), { contadorAsientos: ej.contadorAsientos + 1 })
    tx.update(recibidaRef(eid, f.id), { estado: 'pagada', pago: { ...t, asientoId: ref.id } })
  })
}

export async function deshacerPago(eid: string, f: FacturaRecibida) {
  if (!f.pago) return
  const pago = f.pago
  await runTransaction(db, async (tx) => {
    await leerEjercicioAbierto(tx, eid, anioDe(pago.fecha))
    tx.delete(asientoRef(eid, pago.asientoId))
    tx.update(recibidaRef(eid, f.id), { estado: 'pendiente', pago: null })
  })
}
