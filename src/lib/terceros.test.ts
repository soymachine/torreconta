import { describe, expect, it } from 'vitest'
import { cuentaCoherente, siguienteSubcuenta } from './terceros'

describe('subcuentas de terceros', () => {
  it('siguiente subcuenta libre por tipo', () => {
    const cuentas = [{ codigo: '430' }, { codigo: '4300001' }, { codigo: '4300007' }, { codigo: '4000001' }]
    expect(siguienteSubcuenta('cliente', cuentas)).toBe('4300002')
    expect(siguienteSubcuenta('proveedor', cuentas)).toBe('4000002')
    expect(siguienteSubcuenta('acreedor', cuentas)).toBe('4100001')
  })
  it('los códigos especiales altos no bloquean ni desplazan la numeración', () => {
    const cuentas = ['4000001', '4000002', '4000003', '4000004', '4000005', '4009999', '4000999'].map((codigo) => ({ codigo }))
    expect(siguienteSubcuenta('proveedor', cuentas)).toBe('4000006')
  })
  it('sin ninguna libre devuelve null', () => {
    const todas = Array.from({ length: 9999 }, (_, i) => ({ codigo: '410' + String(i + 1).padStart(4, '0') }))
    expect(siguienteSubcuenta('acreedor', todas)).toBeNull()
  })
  it('coherencia entre tipo y cuenta', () => {
    expect(cuentaCoherente('cliente', '4300002')).toBe(true)
    expect(cuentaCoherente('proveedor', '4300002')).toBe(false)
    expect(cuentaCoherente('acreedor', '4100001')).toBe(true)
    expect(cuentaCoherente('proveedor', '400')).toBe(false)
  })
})

describe('código de subcuenta elegido', () => {
  it('valida formato, prefijo del tipo y duplicados', async () => {
    const { validarCodigoTercero } = await import('./terceros')
    const cuentas = [{ codigo: '4000001' }, { codigo: '4300001' }]
    expect(validarCodigoTercero('proveedor', '4000999', cuentas)).toBeNull()
    expect(validarCodigoTercero('proveedor', '4000001', cuentas)).toBe('La subcuenta 4000001 ya existe.')
    expect(validarCodigoTercero('proveedor', '4000001', cuentas, '4000001')).toBeNull()
    expect(validarCodigoTercero('proveedor', '4300999', cuentas)).toMatch(/debe empezar por 400/)
    expect(validarCodigoTercero('cliente', '43099', cuentas)).toMatch(/7 dígitos/)
    expect(validarCodigoTercero('acreedor', '4100000', cuentas)).toMatch(/a partir de 4100001/)
  })
})

describe('subcuentas desactivadas', () => {
  it('una subcuenta desactivada sin tercero se puede reutilizar', async () => {
    const { validarCodigoTercero, esSubcuentaReutilizable } = await import('./terceros')
    const cuentas = [{ codigo: '4300001', activa: false }, { codigo: '4300002', activa: true }, { codigo: '4300003', activa: false }]
    const terceros = [{ cuenta: '4300003', nombre: 'Cliente Antiguo' }]
    expect(validarCodigoTercero('cliente', '4300001', cuentas, undefined, terceros)).toBeNull()
    expect(esSubcuentaReutilizable('4300001', cuentas, terceros)).toBe(true)
    expect(validarCodigoTercero('cliente', '4300002', cuentas, undefined, terceros)).toBe('La subcuenta 4300002 ya existe.')
    expect(validarCodigoTercero('cliente', '4300003', cuentas, undefined, terceros)).toBe('La subcuenta 4300003 ya es de «Cliente Antiguo».')
    expect(esSubcuentaReutilizable('4300003', cuentas, terceros)).toBe(false)
    expect(esSubcuentaReutilizable('4300009', cuentas, terceros)).toBe(false)
  })
})
