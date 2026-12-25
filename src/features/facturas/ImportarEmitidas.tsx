import { FileUp } from 'lucide-react'
import { useMemo, useState, type ChangeEvent } from 'react'
import { toast } from 'sonner'
import { Checkbox } from '@/components/ui/checkbox'
import { Alert, Button, Field, Select } from '../../components/base'
import { Badge, errorMsg, Euros, formatFecha, Modal, TableWrap, td, tdNum, th, thNum } from '../../components/shared'
import { esImputable } from '../../lib/cuentas'
import { analizarImportacion, leerListadoFacturas, nifValido, type Celda, type EstadoImportacion, type FacturaListado, type FilaImportacion } from '../../lib/importarEmitidas'
import { importarFacturasEmitidas } from '../../services/facturas'
import { useLibros } from '../libros/LibrosProvider'

/** Lee la primera hoja de un .xls/.xlsx en el navegador. SheetJS se carga solo al importar. */
async function leerHoja(archivo: File): Promise<Celda[][]> {
  const XLSX = await import('xlsx')
  const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array', cellDates: false })
  const hoja = libro.Sheets[libro.SheetNames[0]]
  if (!hoja) throw new Error('El archivo no tiene ninguna hoja.')
  // Se rellena desde la columna A para que los índices de columna sean fijos.
  const ref = hoja['!ref'] ? XLSX.utils.decode_range(hoja['!ref']) : null
  if (ref) hoja['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: ref.e })
  return XLSX.utils.sheet_to_json<Celda[]>(hoja, { header: 1, raw: true, blankrows: true, defval: null })
}

const ESTADOS: Record<EstadoImportacion, { texto: string; tono: 'green' | 'amber' | 'slate' | 'sky' }> = {
  nueva: { texto: 'Nueva', tono: 'green' },
  posible: { texto: 'Posible repetida', tono: 'amber' },
  repetida: { texto: 'Repetida', tono: 'slate' },
  error: { texto: 'No importable', tono: 'slate' },
}

const NUEVO = '__nuevo__'

/** Botón «Importar Excel» de facturas emitidas, con resumen previo y revisión de repetidas. */
export function ImportarEmitidas() {
  const { eid, anio, emitidas, terceros, cuentas, ejercicio } = useLibros()
  const [abierto, setAbierto] = useState(false)
  const [archivo, setArchivo] = useState<string | null>(null)
  const [lectura, setLectura] = useState<{ facturas: FacturaListado[]; avisos: string[] } | null>(null)
  const [leyendo, setLeyendo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [asignacion, setAsignacion] = useState<Map<string, string | null>>(new Map())
  const [marcas, setMarcas] = useState<Map<number, boolean>>(new Map())
  const [progreso, setProgreso] = useState<{ fase: 'clientes' | 'facturas'; hechos: number; total: number } | null>(null)
  // Mientras se importa, el resumen se congela: los clientes que se van creando no deben cambiarlo.
  const [congeladas, setCongeladas] = useState<FilaImportacion[] | null>(null)
  const [filtro, setFiltro] = useState<'todas' | EstadoImportacion>('todas')

  const clientes = useMemo(() => terceros.filter((t) => t.tipo === 'cliente'), [terceros])
  const cuentasIngreso = useMemo(() => cuentas.filter((c) => c.codigo.startsWith('7') && esImputable(c, cuentas)), [cuentas])
  const [cuentaIngreso, setCuentaIngreso] = useState('')
  const ingreso = cuentaIngreso || (cuentasIngreso.find((c) => c.codigo === '705') ?? cuentasIngreso[0])?.codigo || ''

  const analizadas = useMemo(
    () => (lectura ? analizarImportacion(lectura.facturas, { anio, existentes: emitidas, clientes, asignacion }) : []),
    [lectura, anio, emitidas, clientes, asignacion],
  )
  const filas = congeladas ?? analizadas
  const marcada = (f: FilaImportacion) => (f.estado === 'nueva' || f.estado === 'posible' ? marcas.get(f.factura.fila) ?? f.estado === 'nueva' : false)
  const elegidas = filas.filter(marcada)
  const cuenta = (e: EstadoImportacion) => filas.filter((f) => f.estado === e).length
  const totalElegido = elegidas.reduce((s, f) => s + (f.calculo?.totalCent ?? 0), 0)

  // Clientes del Excel con alguna factura importable, para revisar a quién se asignan.
  const clientesExcel = useMemo(() => {
    const m = new Map<string, { clave: string; cliente: FacturaListado['cliente']; tercero: FilaImportacion['tercero']; facturas: number }>()
    for (const f of filas) {
      if (f.estado === 'repetida' || f.estado === 'error') continue
      const x = m.get(f.claveCliente) ?? { clave: f.claveCliente, cliente: f.factura.cliente, tercero: f.tercero, facturas: 0 }
      x.facturas++
      m.set(f.claveCliente, x)
    }
    return [...m.values()].sort((a, b) => Number(!!a.tercero) - Number(!!b.tercero) || a.cliente.nombre.localeCompare(b.cliente.nombre))
  }, [filas])
  const clientesNuevos = new Set(elegidas.filter((f) => !f.tercero).map((f) => f.claveCliente)).size

  const reiniciar = () => {
    setArchivo(null)
    setLectura(null)
    setError(null)
    setAsignacion(new Map())
    setMarcas(new Map())
    setProgreso(null)
    setCongeladas(null)
    setFiltro('todas')
  }

  const elegirArchivo = async (e: ChangeEvent<HTMLInputElement>) => {
    const a = e.target.files?.[0]
    e.target.value = ''
    if (!a) return
    reiniciar()
    setArchivo(a.name)
    setLeyendo(true)
    try {
      setLectura(leerListadoFacturas(await leerHoja(a)))
    } catch (err) {
      setError(errorMsg(err))
    } finally {
      setLeyendo(false)
    }
  }

  const importar = async () => {
    setError(null)
    setCongeladas(filas)
    setProgreso({ fase: 'facturas', hechos: 0, total: elegidas.length })
    try {
      const r = await importarFacturasEmitidas(eid, { anio, cuentas, cuentaIngreso: ingreso }, elegidas, (fase, hechos, total) => setProgreso({ fase, hechos, total }))
      toast.success(`${r.facturas} facturas importadas${r.clientesCreados ? ` y ${r.clientesCreados} clientes creados` : ''}.`)
      setAbierto(false)
      reiniciar()
    } catch (err) {
      setError(`${errorMsg(err)} Lo importado hasta el error se ha guardado; vuelve a cargar el Excel para revisar lo que falta.`)
      setProgreso(null)
      setCongeladas(null)
    }
  }

  const visibles = filtro === 'todas' ? filas : filas.filter((f) => f.estado === filtro)
  const importando = progreso !== null

  return (
    <>
      <Button variant="secondary" onClick={() => setAbierto(true)} disabled={ejercicio?.estado !== 'abierto'}>
        <FileUp /> Importar Excel
      </Button>
      {abierto && (
        <Modal title="Importar facturas emitidas desde Excel" onClose={() => !importando && (setAbierto(false), reiniciar())} wide>
          <div className="space-y-4 text-sm">
            <p className="text-slate-600">
              Elige el <strong>Listado de facturas por cliente</strong> exportado a Excel (.xls o .xlsx). Se lee en tu navegador y antes de guardar nada verás
              qué facturas son nuevas y cuáles ya están en TorreConta. Solo se importan facturas de {anio}, con su número original.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium hover:bg-slate-50">
                <FileUp className="size-4" /> {archivo ? 'Elegir otro archivo' : 'Elegir archivo'}
                <input type="file" accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only" onChange={elegirArchivo} disabled={importando} aria-label="Archivo Excel" />
              </label>
              {archivo && <span className="text-slate-500">{leyendo ? `Leyendo ${archivo}…` : archivo}</span>}
            </div>
            {error && <Alert>{error}</Alert>}
            {lectura && lectura.avisos.length > 0 && (
              <Alert tone="info">
                <ul className="list-disc pl-4">{lectura.avisos.slice(0, 8).map((a, i) => <li key={i}>{a}</li>)}</ul>
                {lectura.avisos.length > 8 && <p>…y {lectura.avisos.length - 8} avisos más.</p>}
              </Alert>
            )}

            {lectura && filas.length > 0 && (
              <>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
                  {([['todas', `Todas (${filas.length})`], ['nueva', `Nuevas (${cuenta('nueva')})`], ['posible', `Posibles repetidas (${cuenta('posible')})`], ['repetida', `Repetidas (${cuenta('repetida')})`], ['error', `No importables (${cuenta('error')})`]] as const)
                    .filter(([k]) => k === 'todas' || cuenta(k) > 0)
                    .map(([k, t]) => (
                      <button key={k} type="button" aria-pressed={filtro === k} onClick={() => setFiltro(k)}
                        className={`rounded-full border px-3 py-1 text-xs ${filtro === k ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
                        {t}
                      </button>
                    ))}
                </div>
                {cuenta('repetida') > 0 && (
                  <p className="text-slate-600">Las <strong>repetidas</strong> ya están en TorreConta (mismo número, o mismo cliente, fecha e importe) y no se importarán.</p>
                )}
                {cuenta('posible') > 0 && (
                  <p className="text-amber-800">Las <strong>posibles repetidas</strong> se parecen a otra ya registrada: quedan sin marcar; márcalas si quieres importarlas igualmente.</p>
                )}

                <TableWrap>
                  <div className="max-h-[45vh] overflow-y-auto">
                    <table className="w-full text-sm">
                      <thead className="sticky top-0 bg-slate-50">
                        <tr>
                          <th className={th}><span className="sr-only">Importar</span></th>
                          <th className={th}>Estado</th>
                          <th className={th}>Nº</th>
                          <th className={th}>Fecha</th>
                          <th className={th}>Cliente</th>
                          <th className={thNum}>Base</th>
                          <th className={thNum}>IVA</th>
                          <th className={thNum}>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibles.map((f) => {
                          const e = ESTADOS[f.estado]
                          const seleccionable = f.estado === 'nueva' || f.estado === 'posible'
                          return (
                            <tr key={f.factura.fila} className={`border-t border-slate-100 align-top ${seleccionable ? '' : 'text-slate-400'}`}>
                              <td className={td}>
                                <Checkbox checked={marcada(f)} disabled={!seleccionable || importando} aria-label={`Importar ${f.factura.numero}`}
                                  onCheckedChange={(v) => setMarcas((m) => new Map(m).set(f.factura.fila, v === true))} />
                              </td>
                              <td className={td}>
                                <Badge tone={e.tono}>{e.texto}</Badge>
                                {f.motivo && <span className="mt-1 block max-w-xs text-xs text-slate-500">{f.motivo}</span>}
                              </td>
                              <td className={`${td} whitespace-nowrap font-mono`}>{f.factura.numero}</td>
                              <td className={`${td} whitespace-nowrap`}>{formatFecha(f.factura.fecha)}</td>
                              <td className={td}>
                                {f.factura.cliente.nombre}
                                <span className="block text-xs text-slate-400">{f.tercero ? `→ ${f.tercero.nombre}` : 'cliente nuevo'}{f.factura.referencia && ` · ${f.factura.referencia}`}</span>
                              </td>
                              <td className={tdNum}><Euros cents={Math.round(f.factura.base * 100)} /></td>
                              <td className={tdNum}>
                                <Euros cents={Math.round(f.factura.iva * 100)} />
                                {f.ivaPct > 0 && f.ivaPct !== 21 && <span className="block text-xs text-slate-400">{f.ivaPct} %</span>}
                              </td>
                              <td className={`${tdNum} font-medium`}><Euros cents={Math.round(f.factura.total * 100)} /></td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </TableWrap>

                {clientesExcel.length > 0 && (
                  <details className="rounded-lg border border-slate-200 p-3" open={clientesExcel.some((c) => !c.tercero) && clientesExcel.length <= 12}>
                    <summary className="cursor-pointer font-medium">
                      Clientes: {clientesExcel.filter((c) => c.tercero).length} ya existen · {clientesExcel.filter((c) => !c.tercero).length} se crearán
                    </summary>
                    <p className="mt-2 text-slate-600">Se buscan por NIF y, si no lo hay, por nombre. Si un cliente ya existe con otro nombre, elígelo para no duplicarlo.</p>
                    <div className="mt-2 max-h-64 space-y-2 overflow-y-auto">
                      {clientesExcel.map((c) => (
                        <div key={c.clave} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr]">
                          <div>
                            {c.cliente.nombre} <span className="text-xs text-slate-500">{c.cliente.nif || 'sin NIF'}{c.cliente.nif && !nifValido(c.cliente.nif) && ' (no válido, no se guardará)'} · {c.facturas} {c.facturas === 1 ? 'factura' : 'facturas'}</span>
                          </div>
                          <Select value={c.tercero?.id ?? NUEVO} aria-label={`Cliente de TorreConta para ${c.cliente.nombre}`} disabled={importando}
                            onChange={(e) => { const v = e.target.value; setAsignacion((m) => new Map(m).set(c.clave, v === NUEVO ? null : v)) }}>
                            <option value={NUEVO}>Crear cliente nuevo</option>
                            {clientes.map((t) => <option key={t.id} value={t.id}>{t.nombre}{t.nif ? ` · ${t.nif}` : ''}</option>)}
                          </Select>
                        </div>
                      ))}
                    </div>
                  </details>
                )}

                <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-3">
                  <Field label="Cuenta de ingresos" className="w-72">
                    <Select value={ingreso} onChange={(e) => setCuentaIngreso(e.target.value)} disabled={importando} aria-label="Cuenta de ingresos">
                      {cuentasIngreso.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nombre}</option>)}
                    </Select>
                  </Field>
                  <div className="text-right">
                    <p className="mb-2 text-slate-600">
                      {elegidas.length} {elegidas.length === 1 ? 'factura' : 'facturas'} · <Euros cents={totalElegido} />
                      {clientesNuevos > 0 && ` · ${clientesNuevos} ${clientesNuevos === 1 ? 'cliente nuevo' : 'clientes nuevos'}`}
                    </p>
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" onClick={() => { setAbierto(false); reiniciar() }} disabled={importando}>Cancelar</Button>
                      <Button onClick={importar} disabled={importando || elegidas.length === 0 || !ingreso}>
                        {progreso ? (progreso.fase === 'clientes' ? `Creando clientes ${progreso.hechos}/${progreso.total}…` : `Importando facturas ${progreso.hechos}/${progreso.total}…`) : `Importar ${elegidas.length} ${elegidas.length === 1 ? 'factura' : 'facturas'}`}
                      </Button>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
