import type { DatasetCell, DatasetColumn } from './contracts.ts'

/**
 * Exportación a CSV/JSON/TSV (T-030). Funciones puras: la descarga y el portapapeles están en `ExportMenu`.
 *
 * CSV seguro para hojas de cálculo (CSV Formula Injection, OWASP): una celda de TEXTO que empieza por `=`, `+`, `-`, `@`,
 * tabulador o retorno de carro se antepone con `'`, que Excel/LibreOffice/Sheets no muestran y evita que se evalúe como
 * fórmula. Los valores NUMÉRICOS (números JSON, p. ej. -5) y los textos que son un literal numérico estricto (decimales,
 * enteros enormes, NaN, Infinity, que el servidor envía como texto) no se tocan. Limitación: un texto legítimo como «-abc» se
 * exporta como «'-abc» y, al leer ese CSV con un programa que no sea una hoja de cálculo, aparecerá la comilla. El JSON no
 * se modifica nunca (conserva nulos, números, booleanos y textos tal cual).
 */

export type Row = readonly DatasetCell[]

const FORMULA_START = /^[=+\-@\t\r]/

// El servidor envía como TEXTO los DECIMAL, los enteros enormes y NaN/Infinity: un literal numérico estricto no puede ser una
// fórmula, así que no se prefija (si no, todo decimal negativo saldría como «'-1.50»).
const NUMERIC_LITERAL = /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$|^[+-]?Infinity$|^NaN$/

export const neutralizeFormula = (text: string): string => (FORMULA_START.test(text) && !NUMERIC_LITERAL.test(text) ? `'${text}` : text)

function csvField(cell: DatasetCell, delimiter: string): string {
  if (cell === null) return ''
  const text = typeof cell === 'string' ? neutralizeFormula(cell) : String(cell)
  return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function delimited(columns: readonly DatasetColumn[], rows: readonly Row[], delimiter: string, eol: string): string {
  const header = columns.map((c) => csvField(c.name, delimiter)).join(delimiter)
  return [header, ...rows.map((row) => row.map((cell) => csvField(cell, delimiter)).join(delimiter))].join(eol) + eol
}

/** CSV RFC 4180: delimitador coma, comillas dobles, fin de línea CRLF, nulos como campo vacío. */
export const toCsv = (columns: readonly DatasetColumn[], rows: readonly Row[]): string => delimited(columns, rows, ',', '\r\n')

/** Texto separado por tabuladores para pegar en una hoja de cálculo (misma neutralización de fórmulas). */
export const toTsv = (columns: readonly DatasetColumn[], rows: readonly Row[]): string => delimited(columns, rows, '\t', '\n')

/** JSON: lista de objetos {columna: valor}. Nulos y tipos se conservan; los números enormes ya vienen como texto. */
export function toJson(columns: readonly DatasetColumn[], rows: readonly Row[]): string {
  const records = rows.map((row) => {
    const record: Record<string, DatasetCell> = {}
    columns.forEach((column, i) => {
      Object.defineProperty(record, column.name, { value: row[i], enumerable: true, writable: true, configurable: true })
    })
    return record
  })
  return JSON.stringify(records, null, 2)
}

/** Nombre de archivo seguro: sin rutas ni caracteres reservados, acotado y con extensión controlada. */
export function safeFileName(base: string, scope: string, ext: 'csv' | 'json'): string {
  const clean = (text: string) =>
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/\.[A-Za-z0-9]{1,8}$/, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 60)
  return `${clean(base) || 'datos'}-${clean(scope) || 'export'}.${ext}`
}
