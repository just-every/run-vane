// Strict reconciliation retains empty CSV records so row numbers match the original export.
export function csvRows(text: string, strict = false): string[][] {
  const out: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') {
        quoted = false;
        if (strict && i+1 < text.length && !',\r\n'.includes(text[i+1]!)) throw new SyntaxError('Invalid CSV quoting');
      } else cell += c;
      continue;
    }
    if (strict && c === '"' && cell !== '') throw new SyntaxError('Invalid CSV quoting');
    if (c === '"' && cell === '') quoted = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; } else cell += c;
  }
  if (strict && quoted) throw new SyntaxError('Unclosed CSV quote');
  if (cell !== '' || row.length || (strict && text.length > 0 && !/[\r\n]$/.test(text))) { row.push(cell); out.push(row); }
  return strict ? out : out.filter(r => r.some(v => v !== ''));
}
