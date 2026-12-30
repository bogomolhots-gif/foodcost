// Match the SheetJS delimiter sample. Let SheetJS resolve ties and unusual formats.
function guessSeparator(text) {
  const count = { ";": 0, ",": 0, "\t": 0, "|": 0 };
  let quoted = false;
  for (const char of text.slice(0, 1024)) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && Object.hasOwn(count, char)) count[char]++;
  }
  const [first, second] = Object.keys(count).sort((a, b) => count[b] - count[a]);
  return count[first] > count[second] ? first : null;
}

// Fast path for rectangular text exports only. Returning null always sends the
// original decoded text (never a partial table) through the workbook reader.
export function readSimpleCsv(text, { menuSales = false } = {}) {
  if (text.length > 1024 * 1024 || !/^[a-zа-яё"]/iu.test(text) ||
      /^(?:ID|TABL|socialcalc:version:)|[\x00-\x08\x0b\x0c\x0e-\x1f\ufeff\ufffd]/.test(text)) return null;
  const directive = /^sep=([;,\t|])(?:\r\n|\r|\n)/.exec(text);
  if (!directive && text.startsWith("sep=")) return null;
  const sep = directive?.[1] ?? guessSeparator(text);
  if (!sep) return null;

  const rows = [];
  // The sales preview accepts 4096 data rows plus a header. Keep one
  // extra row on this path so it can also reject 4097 without loading
  // SheetJS. Never truncate the input or change other imports' threshold.
  const maxRows = menuSales ? 4096 + 2 : 4096;
  let row = [], width = 0, start = directive?.[0].length ?? 0, quoted = false;
  for (let i = start; i <= text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (i === start) quoted = true;
      else if (!quoted) return null;
      else if (text[i + 1] === '"') i++;
      else {
        quoted = false;
        const next = text[i + 1];
        if (next && next !== sep && next !== "\r" && next !== "\n") return null;
      }
      continue;
    }
    if (quoted || (i < text.length && char !== sep && char !== "\r" && char !== "\n")) continue;
    row.push(text[start] === '"' ? text.slice(start + 1, i - 1).replace(/""/g, '"') : text.slice(start, i));
    if (row.length > 64) return null;
    if (char === "\r" && text[i + 1] === "\n") i++;
    start = i + 1;
    if (char === sep) continue;
    if (row.length > 1 || row[0] !== "") {
      // Even an all-empty record can set the workbook's column count.
      if (!width) width = row.length;
      if (width < 2 || row.length !== width) return null;
      if (row.some(Boolean)) rows.push(row);
      if (rows.length > maxRows) return null;
    }
    row = [];
  }
  return !quoted && rows.length >= 2 ? rows : null;
}
