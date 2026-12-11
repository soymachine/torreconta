import { describe, expect, it } from 'vitest'
import { facturasEntre } from './exportarFacturasPdf'

describe('facturasEntre', () => {
  const f = (fecha: string, numero: string) => ({ fecha, numero })
  const lista = [f('2026-04-01', 'A-10'), f('2026-03-31', 'A-9'), f('2026-01-15', 'A-2'), f('2026-01-15', 'A-10'), f('2026-07-01', 'A-11')]

  it('incluye las dos fechas límite y ordena por fecha y número', () => {
    expect(facturasEntre(lista, '2026-01-15', '2026-04-01').map((x) => x.numero)).toEqual(['A-2', 'A-10', 'A-9', 'A-10'])
  })

  it('deja fuera lo que cae fuera de la franja', () => {
    expect(facturasEntre(lista, '2026-04-02', '2026-06-30')).toEqual([])
  })
})
