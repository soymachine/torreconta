import { FileDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button, Field, Input } from '../../components/base'
import { Modal } from '../../components/shared'
import type { FacturaEmitida, FacturaRecibida } from '../../lib/tipos'
import { useLogo } from '../empresa/useLogo'
import { useLibros } from '../libros/LibrosProvider'
import { exportarFacturasPdf, facturasEntre, type TipoListado } from './exportarFacturasPdf'

const TRIMESTRES = [
  ['1T', '01-01', '03-31'],
  ['2T', '04-01', '06-30'],
  ['3T', '07-01', '09-30'],
  ['4T', '10-01', '12-31'],
] as const

/** Botón «Exportar PDF» que pide la franja de fechas (dentro del ejercicio activo). */
export function ExportarFacturasPdf({ tipo, facturas }: { tipo: TipoListado; facturas: (FacturaEmitida | FacturaRecibida)[] }) {
  const { anio, empresa } = useLibros()
  const logo = useLogo()
  const inicio = `${anio}-01-01`
  const fin = `${anio}-12-31`
  const [abierto, setAbierto] = useState(false)
  const [desde, setDesde] = useState(inicio)
  const [hasta, setHasta] = useState(fin)
  const [exportando, setExportando] = useState(false)

  const valido = desde >= inicio && hasta <= fin && desde <= hasta
  const seleccion = useMemo(() => (valido ? facturasEntre(facturas, desde, hasta) : []), [facturas, desde, hasta, valido])

  const abrir = () => {
    setDesde(inicio)
    setHasta(fin)
    setAbierto(true)
  }

  const generar = async () => {
    setExportando(true)
    try {
      await exportarFacturasPdf({ tipo, empresa, desde, hasta, facturas: seleccion, logo })
      setAbierto(false)
    } catch {
      toast.error('No se ha podido generar el PDF.')
    } finally {
      setExportando(false)
    }
  }

  const rango = (d: string, h: string) => {
    setDesde(d)
    setHasta(h)
  }

  return (
    <>
      <Button variant="secondary" onClick={abrir}>
        <FileDown /> Exportar PDF
      </Button>
      {abierto && (
        <Modal title={`Exportar facturas ${tipo} en PDF`} onClose={() => setAbierto(false)}>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" className="px-2.5 py-1" onClick={() => rango(inicio, fin)}>Año {anio}</Button>
              {TRIMESTRES.map(([t, d, h]) => (
                <Button key={t} variant="secondary" className="px-2.5 py-1" onClick={() => rango(`${anio}-${d}`, `${anio}-${h}`)}>{t}</Button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Fecha inicio">
                <Input type="date" value={desde} min={inicio} max={fin} onChange={(e) => setDesde(e.target.value)} aria-label="Fecha inicio" />
              </Field>
              <Field label="Fecha fin">
                <Input type="date" value={hasta} min={desde || inicio} max={fin} onChange={(e) => setHasta(e.target.value)} aria-label="Fecha fin" />
              </Field>
            </div>
            <p className="text-sm text-slate-600">
              {valido
                ? `${seleccion.length} ${seleccion.length === 1 ? 'factura' : 'facturas'} en la franja elegida.`
                : `Elige fechas del ejercicio ${anio}, con la de inicio anterior o igual a la de fin.`}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setAbierto(false)}>Cancelar</Button>
              <Button onClick={generar} disabled={exportando || !valido || !seleccion.length}>
                {exportando ? 'Generando…' : 'Generar PDF'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
