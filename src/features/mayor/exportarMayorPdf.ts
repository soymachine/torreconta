/**
 * Libro mayor de una cuenta (o prefijo) en PDF, generado en el navegador.
 * jsPDF se carga solo al exportar.
 */
import { formatEuros } from '../../lib/money'
import type { Logo } from '../../lib/logo'
import { dibujarLogo, piePaginas, textoPdf as limpio } from '../../lib/pdf'
import type { AsientoData } from '../../lib/asientos'
import type { MovimientoMayor } from '../../lib/saldos'

export interface DatosPdfMayor {
  empresa: { razonSocial: string; nif: string }
  anio: number
  cuenta: string
  nombreCuenta?: string
  movs: MovimientoMayor<AsientoData>[]
  logo: Logo | null
}

const fecha = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '')
const euros = (c: number) => (c ? limpio(formatEuros(c)) : '')

export async function exportarMayorPdf(d: DatosPdfMayor): Promise<void> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margen = 12
  let y = margen
  y = await dibujarLogo(doc, d.logo, margen, y)

  const conCuenta = d.cuenta.length < 7
  const titulo = d.nombreCuenta ? `${d.cuenta} · ${d.nombreCuenta}` : conCuenta ? `Cuentas ${d.cuenta}…` : d.cuenta
  doc.setFont('helvetica', 'bold').setFontSize(14).text('Libro mayor', margen, y + 4)
  doc.setFont('helvetica', 'normal').setFontSize(10).text(limpio(titulo), margen, y + 9.5)
  doc.setFontSize(8.5).setTextColor(90)
  doc.text(`${d.empresa.razonSocial} · NIF ${d.empresa.nif}`, margen, y + 14)
  doc.text(`Ejercicio ${d.anio} · generado el ${new Date().toLocaleDateString('es-ES')}`, margen, y + 18)
  doc.setTextColor(0)

  const debe = d.movs.reduce((s, m) => s + m.debe, 0)
  const haber = d.movs.reduce((s, m) => s + m.haber, 0)
  const numCols = conCuenta ? 7 : 6

  autoTable(doc, {
    startY: y + 22,
    margin: { left: margen, right: margen, bottom: 14 },
    head: [['Fecha', 'Asiento', ...(conCuenta ? ['Cuenta'] : []), 'Concepto', 'Debe', 'Haber', 'Saldo']],
    body: d.movs.map((m) => [
      fecha(m.asiento.fecha),
      String(m.asiento.numero),
      ...(conCuenta ? [m.cuenta] : []),
      limpio(m.concepto),
      euros(m.debe),
      euros(m.haber),
      limpio(formatEuros(m.saldo)),
    ]),
    foot: [[{ content: 'Totales', colSpan: numCols - 3 }, limpio(formatEuros(debe)), limpio(formatEuros(haber)), limpio(formatEuros(debe - haber))]],
    showFoot: 'lastPage',
    theme: 'striped',
    styles: { font: 'helvetica', fontSize: 8, cellPadding: { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 }, overflow: 'linebreak' },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
    footStyles: { fillColor: [226, 232, 240], textColor: 20, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [244, 246, 249] },
    columnStyles: Object.fromEntries([
      [0, { cellWidth: 18 }],
      [1, { cellWidth: 14 }],
      ...(conCuenta ? [[2, { cellWidth: 20 }]] : []),
      [numCols - 3, { cellWidth: 24, halign: 'right' }],
      [numCols - 2, { cellWidth: 24, halign: 'right' }],
      [numCols - 1, { cellWidth: 26, halign: 'right' }],
    ]),
    didParseCell: (c) => {
      if ((c.section === 'head' || c.section === 'foot') && c.column.index >= numCols - 3) c.cell.styles.halign = 'right'
    },
  })

  piePaginas(doc, margen)
  doc.save(`mayor-${d.cuenta}-${d.anio}.pdf`)
}
