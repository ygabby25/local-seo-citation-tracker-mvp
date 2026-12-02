const FIELDS = [
  'directory', 'current_name', 'current_address', 'current_phone', 'listing_url',
  'notes', 'last_checked_at', 'recheck_interval_days'
];
const FORMULA = /^[\s']*[=+@-]|^[\t\r\n]/;

function exportCitations(rows) {
  const quote = (value) => {
    let field = String(value ?? '');
    if (FORMULA.test(field)) field = "'" + field;
    return '"' + field.replaceAll('"', '""') + '"';
  };
  return [FIELDS.join(','), ...rows.map(row => FIELDS.map(field => quote(row[field])).join(','))]
    .join('\r\n') + '\r\n';
}

function parseCitations(csv) {
  if (typeof csv !== 'string' || !csv.trim()) throw new Error('Select a non-empty CSV file.');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const finishField = () => {
    row.push(field.startsWith("'") && FORMULA.test(field.slice(1)) ? field.slice(1) : field);
    field = '';
    closed = false;
  };
  const finishRow = () => {
    finishField();
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  const input = csv.replace(/^\uFEFF/, '');
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char !== '"') field += char;
      else if (input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === ',') finishField();
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      finishRow();
    } else if (!closed && char === '"' && !field) quoted = true;
    else if (closed || char === '"') throw new Error('Invalid CSV quoting.');
    else field += char;
  }
  if (quoted) throw new Error('Unclosed quoted CSV field.');
  finishRow();
  const headers = rows.shift()?.map(name => name.trim()) || [];
  if (!headers.includes('directory') || !headers.some(name => FIELDS.slice(1).includes(name)) ||
      headers.some(name => !FIELDS.includes(name)) || new Set(headers).size !== headers.length) {
    throw new Error('Use the export headers, including directory and at least one citation field.');
  }
  return rows.map((values, index) => {
    if (values.length !== headers.length) throw new Error(`CSV record ${index + 2}: incorrect field count.`);
    return Object.fromEntries(headers.map((header, column) => [header, values[column]]));
  });
}

module.exports = { exportCitations, parseCitations };
