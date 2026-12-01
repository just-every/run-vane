// RFC 4180 rows of an export page: quoted cells, doubled quotes, CRLF or LF line ends; blank rows are skipped.
export function csvRows(text: string, { strict = false } = {}): string[][] {
  const out: string[][] = []; let row: string[] = [], cell = '', quoted = false, closed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') { quoted = false; closed = true; } else cell += c; continue; }
    if (strict && ((closed && ![',', '\r', '\n'].includes(c)) || (c === '"' && cell !== ''))) throw new Error('Invalid quoted CSV cell');
    closed = false;
    if (c === '"' && cell === '') quoted = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; } else cell += c;
  }
  if (strict && quoted) throw new Error('Unclosed quoted CSV cell');
  if (cell !== '' || row.length) { row.push(cell); out.push(row); }
  return out.filter(r => r.some(v => v !== ''));
}
