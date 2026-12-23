/**
 * Minimal RFC 4180 CSV parser / serializer.
 * Handles quoted fields, escaped quotes (""), embedded commas/newlines, CRLF and a UTF-8 BOM.
 */

/** @param {string} text @returns {string[][]} */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }

  // Drop rows that are completely blank (empty lines, ",,,,").
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

/** @param {unknown[][]} rows */
export function stringifyCsv(rows) {
  return rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

function cell(value) {
  const s = value == null ? '' : String(value);
  return /[",\r\n]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
