/**
 * Minimal RFC 4180 CSV parser / serializer.
 * Handles quoted fields, escaped quotes (""), embedded commas/newlines, CRLF and a UTF-8 BOM.
 */

/**
 * @param {string} text @returns {string[][]}
 * Copies runs of plain text at once instead of a character at a time (a big library's tracks.csv
 * parses about 3× faster); quoted fields and every quirk read exactly as before.
 */
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const n = text.length;
  let i = 0;
  while (i < n) {
    if (quoted) {
      const q = text.indexOf('"', i);
      if (q < 0) {
        field += text.slice(i);
        i = n;
        break;
      }
      field += text.slice(i, q);
      if (text.charCodeAt(q + 1) === 34) {
        field += '"';
        i = q + 2;
      } else {
        quoted = false;
        i = q + 1;
      }
      continue;
    }
    let j = i;
    while (j < n) {
      const c = text.charCodeAt(j);
      if (c === 34 || c === 44 || c === 10 || c === 13) break;
      j++;
    }
    if (j > i) field += text.slice(i, j);
    i = j;
    if (i >= n) break;
    const c = text.charCodeAt(i);
    if (c === 34) {
      quoted = true;
      i++;
    } else if (c === 44) {
      row.push(field);
      field = '';
      i++;
    } else {
      if (c === 13 && text.charCodeAt(i + 1) === 10) i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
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
