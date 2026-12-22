import { format } from "date-fns"
import { jsPDF } from "jspdf"
import autoTable from "jspdf-autotable"

export type PdfExportResult = { ok: true } | { ok: false; error: string }
export type PdfBlobResult = { ok: true; blob: Blob; filename: string } | { ok: false; error: string }

function createPdfDocument(
  title: string,
  headers: string[],
  rows: (string | number)[][]
) {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" })

  doc.setFontSize(16)
  doc.text(`HO SEGURIDAD - ${title}`, 14, 12)
  doc.setFontSize(9)
  doc.text(format(new Date(), "dd/MM/yyyy HH:mm"), doc.internal.pageSize.getWidth() - 40, 12)

  autoTable(doc, {
    head: [headers],
    body: rows,
    startY: 20,
    theme: "grid",
    headStyles: { fillColor: [30, 58, 138], textColor: 250, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [247, 247, 247] },
    styles: { fontSize: 8, cellPadding: 2, valign: "top", overflow: "linebreak" },
    margin: { left: 14, right: 14 },
    didDrawPage: () => {
      doc.setFontSize(8)
      doc.text(
        `Generado ${format(new Date(), "dd/MM/yyyy HH:mm")}`,
        14,
        doc.internal.pageSize.getHeight() - 6
      )
    },
  })

  return doc
}

function getDatedPdfFilename(filename: string) {
  return `${filename}_${format(new Date(), "yyyyMMdd")}.pdf`
}

export function createPdfBlob(
  title: string,
  headers: string[],
  rows: (string | number)[][],
  filename: string
): PdfBlobResult {
  try {
    const doc = createPdfDocument(title, headers, rows)
    return { ok: true, blob: doc.output("blob"), filename: getDatedPdfFilename(filename) }
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error al generar PDF"
    return { ok: false, error: message }
  }
}

export function exportToPdf(
  title: string,
  headers: string[],
  rows: (string | number)[][],
  filename: string
): PdfExportResult {
  try {
    const doc = createPdfDocument(title, headers, rows)

    doc.save(getDatedPdfFilename(filename))
    return { ok: true }
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error al generar PDF"
    return { ok: false, error: message }
  }
}
