/** Parses CSV with quoted fields. Detects the separator, because German Excel writes semicolons. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "");
  const header = source.slice(0, source.search(/[\r\n]|$/));
  const separator = [";", ",", "\t"].reduce((best, c) => (header.split(c).length > header.split(best).length ? c : best));
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const endRow = () => { row.push(field); field = ""; if (row.some((f) => f.trim())) rows.push(row); row = []; };
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === separator) { row.push(field); field = ""; }
    else if (c === "\n") endRow();
    else if (c !== "\r") field += c;
  }
  if (quoted) throw new Error("A quoted field is never closed");
  endRow();
  return rows;
}

/** Writes CSV that Excel opens correctly and that can't run formulas. */
export function toCsv(rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null) => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return "\uFEFF" + rows.map((r) => r.map(cell).join(";")).join("\r\n") + "\r\n";
}
