export class CsvSyntaxError extends Error {
  constructor(readonly row: number) { super(`Invalid CSV quoting in row ${row}`) }
}

// RFC 4180 rows of an export page: quoted cells, doubled quotes, CRLF or LF line ends; blank rows are skipped.
export function csvRows(text: string, { strict = false } = {}): string[][] {
  const out: string[][] = []
  let row: string[] = [], cell = '', quoted = false, closedQuote = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') { quoted = false; closedQuote = strict }
      else cell += c
      continue
    }
    if (c === ',') { row.push(cell); cell = ''; closedQuote = false }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      out.push(row)
      row = []
      cell = ''
      closedQuote = false
    } else if (closedQuote || (strict && c === '"' && cell !== '')) {
      throw new CsvSyntaxError(out.length + 1)
    } else if (c === '"' && cell === '') quoted = true
    else cell += c
  }
  if (strict && quoted) throw new CsvSyntaxError(out.length + 1)
  if (cell !== '' || row.length) { row.push(cell); out.push(row) }
  return out.filter(r => r.some(v => v !== ''))
}
