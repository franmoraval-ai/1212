import * as ExcelJS from "exceljs"
import { format } from "date-fns"

export type ExcelExportResult = { ok: true } | { ok: false; error: string }

export async function exportToExcel(
  data: Record<string, unknown>[],
  sheetName: string,
  columns: { header: string; key: string; width?: number }[],
  filename: string
): Promise<ExcelExportResult> {
  try {
    const workbook = new ExcelJS.Workbook()
    const sheet = workbook.addWorksheet(sheetName, { properties: { tabColor: { argb: "FFC5A059" } } })

    sheet.columns = columns
    data.forEach((row) => sheet.addRow(row))

    sheet.views = [{ state: "frozen", ySplit: 1 }]
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: Math.max(columns.length, 1) },
    }

    const headerRow = sheet.getRow(1)
    headerRow.font = { bold: true, color: { argb: "FFF8F5EE" } }
    headerRow.alignment = { vertical: "middle", horizontal: "center", wrapText: true }
    headerRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E3A8A" },
    }
    headerRow.height = 26

    sheet.eachRow((row, rowNumber) => {
      row.alignment = { vertical: "top", wrapText: true }
      if (rowNumber > 1 && rowNumber % 2 === 0) {
        row.eachCell((cell) => {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFF7F7F7" },
          }
        })
      }
      row.eachCell((cell) => {
        cell.border = {
          top: { style: "thin", color: { argb: "FFD9D9D9" } },
          left: { style: "thin", color: { argb: "FFD9D9D9" } },
          bottom: { style: "thin", color: { argb: "FFD9D9D9" } },
          right: { style: "thin", color: { argb: "FFD9D9D9" } },
        }
      })
    })

    const buffer = await workbook.xlsx.writeBuffer()
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })
    const url = window.URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `${filename}_${format(new Date(), "yyyyMMdd")}.xlsx`
    anchor.click()
    window.URL.revokeObjectURL(url)
    return { ok: true }
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error al generar Excel"
    return { ok: false, error: message }
  }
}
