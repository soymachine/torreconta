/** Tipos de los documentos de negocio que se guardan en Firestore. */
import type { CalculoFactura, LineaFactura } from './contabilizacion'
import type { Cents } from './money'

export type TipoTercero = 'cliente' | 'proveedor' | 'acreedor'

export interface Tercero {
  id: string
  tipo: TipoTercero
  nombre: string
  nif: string
  email: string
  domicilio: string
  cuenta: string
  categoriaPorDefectoId: string | null
  /** Subcuenta de gasto que se preselecciona en sus facturas (si su categoría tiene subcuentas). */
  cuentaGastoPorDefecto?: string | null
  activo: boolean
}

export interface Categoria {
  id: string
  nombre: string
  color: string
  cuentaGasto: string
  activa: boolean
}

export interface MovimientoTesoreria {
  fecha: string
  cuenta: string
  asientoId: string
}

interface FacturaBase extends CalculoFactura {
  id: string
  ejercicio: number
  numero: string
  fecha: string
  terceroId: string
  terceroNombre: string
  terceroNif: string
  terceroCuenta: string
  lineas: LineaFactura[]
  asientoId: string
}

export interface FacturaEmitida extends FacturaBase {
  secuencia: number
  cuentaIngreso: string
  estado: 'pendiente' | 'cobrada'
  cobro: MovimientoTesoreria | null
  /**
   * Importada de otro programa: conserva su número original y no forma parte
   * de la serie de TorreConta (no cuenta para la numeración ni se renumera).
   */
  importada?: boolean
}

export interface FacturaRecibida extends FacturaBase {
  categoriaId: string
  /** Cuenta (o subcuenta) 6xx donde se contabilizó; si falta, la de la categoría. */
  cuentaGasto?: string
  /** Fecha de vencimiento (AAAA-MM-DD); si falta, la de la factura. */
  vencimiento?: string
  ivaDeducible: boolean
  estado: 'pendiente' | 'pagada'
  pago: MovimientoTesoreria | null
  /**
   * Pagada antes de recibir la factura: el asiento del banco contra el
   * proveedor ya se hizo a mano, así que no hay asiento de pago (`pago` es null).
   */
  pagoPrevio?: boolean
}

export interface Ejercicio {
  anio: number
  estado: 'abierto' | 'cerrado'
  contadorAsientos: number
  contadorFacturas?: number
}

export type { Cents }
