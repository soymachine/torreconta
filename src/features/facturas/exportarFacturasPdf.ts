/**
 * Listado de facturas emitidas o recibidas entre dos fechas, en PDF.
 * jsPDF se carga solo al exportar.
 */
import { formatEuros } from '../../lib/money'
import type { Logo } from '../../lib/logo'
import { dibujarLogo, piePaginas, textoPdf as limpio } from '../../lib/pdf'
import type { FacturaEmitida, FacturaRecibida } from '../../lib/tipos'

export type TipoListado = 'emitidas' | 'recibidas'

export interface DatosPdfFacturas {
  tipo: TipoListado
  empresa: { razonSocial: string; nif: string }
  desde: string
  hasta: string
  facturas: (FacturaEmitida | FacturaRecibida)[]
  logo: Logo | null
}

const fecha = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '')
const euros = (c: number) => limpio(formatEuros(c))

/** Facturas con fecha entre `desde` y `hasta` (ambas incluidas), por fecha y número. */
export function facturasEntre<F extends { fecha: string; numero: string }>(facturas: readonly F[], desde: string, hasta: string): F[] {
  return facturas
    .filter((f) => f.fecha >= desde && f.fecha <= hasta)
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero.localeCompare(b.numero, 'es', { numeric: true }))
}

export async function exportarFacturasPdf(d: DatosPdfFacturas): Promise<void> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margen = 12
  let y = margen
  y = await dibujarLogo(doc, d.logo, margen, y)

  const emitidas = d.tipo === 'emitidas'
  doc.setFont('helvetica', 'bold').setFontSize(14).text(emitidas ? 'Facturas emitidas' : 'Facturas recibidas', margen, y + 4)
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(90)
  doc.text(limpio(`${d.empresa.razonSocial} · NIF ${d.empresa.nif}`), margen, y + 9)
  doc.text(`Del ${fecha(d.desde)} al ${fecha(d.hasta)} · ${d.facturas.length} facturas · generado el ${new Date().toLocaleDateString('es-ES')}`, margen, y + 13)
  doc.setTextColor(0)

  const tot = d.facturas.reduce((s, f) => ({ base: s.base + f.baseCent, iva: s.iva + f.cuotaIvaCent, total: s.total + f.totalCent }), { base: 0, iva: 0, total: 0 })

  autoTable(doc, {
    startY: y + 17,
    margin: { left: margen, right: margen, bottom: 14 },
    head: [['Fecha', emitidas ? 'Cliente' : 'Proveedor', 'Nº fra.', 'Importe bruto', 'IVA', 'Importe total']],
    body: d.facturas.map((f) => [fecha(f.fecha), limpio(f.terceroNombre), limpio(f.numero), euros(f.baseCent), euros(f.cuotaIvaCent), euros(f.totalCent)]),
    foot: [[{ content: `Totales (${d.facturas.length} facturas)`, colSpan: 3 }, euros(tot.base), euros(tot.iva), euros(tot.total)]],
    showFoot: 'lastPage',
    theme: 'striped',
    styles: { font: 'helvetica', fontSize: 8, cellPadding: { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 }, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [226, 232, 240], textColor: 20, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [244, 246, 249] },
    columnStyles: {
      0: { cellWidth: 19 },
      1: { cellWidth: 'auto' },
      2: { cellWidth: 30 },
      3: { cellWidth: 26, halign: 'right' },
      4: { cellWidth: 24, halign: 'right' },
      5: { cellWidth: 26, halign: 'right' },
    },
    didParseCell: (c) => {
      if ((c.section === 'head' || c.section === 'foot') && c.column.index >= 3) c.cell.styles.halign = 'right'
    },
  })

  piePaginas(doc, margen)
  doc.save(`facturas-${d.tipo}-${d.desde}-${d.hasta}.pdf`)
}
