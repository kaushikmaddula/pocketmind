/**
 * JavaScript evaluated inside the QuickJS sandbox before the model's code. It talks to the host only through
 * `__log(level, text)` and `__emit(kind, title, content)`. QuickJS has no Intl, so Indian number formatting is
 * done by hand in `inr()`.
 */
export const PRELUDE = String.raw`
"use strict";
const __fmt = (v) => {
  if (typeof v === 'string') return v;
  if (v === undefined) return 'undefined';
  if (typeof v === 'function') return '[Function ' + (v.name || 'anonymous') + ']';
  if (v instanceof Error) return v.name + ': ' + v.message;
  if (typeof v === 'bigint') return v.toString() + 'n';
  try {
    return JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() + 'n' : x instanceof Map ? Object.fromEntries(x) : x instanceof Set ? [...x] : x), 2);
  } catch (e) { return String(v); }
};
const __mk = (level) => (...a) => __log(level, a.map(__fmt).join(' '));
globalThis.console = { log: __mk('log'), info: __mk('info'), warn: __mk('warn'), error: __mk('error'), debug: __mk('debug'),
  table: (rows, cols) => __log('log', table(rows, cols)) };

/** Markdown table from an array of objects or arrays. */
globalThis.table = function table(rows, columns) {
  if (!Array.isArray(rows) || rows.length === 0) return '(empty table)';
  const isObj = rows[0] !== null && typeof rows[0] === 'object' && !Array.isArray(rows[0]);
  const cols = columns || (isObj ? [...new Set(rows.flatMap((r) => Object.keys(r || {})))] : rows[0].map((_, i) => String(i)));
  const cell = (v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(Math.round(v * 1e6) / 1e6) : String(v)).replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const body = rows.map((r) => '| ' + cols.map((c, i) => cell(isObj ? r[c] : r[i])).join(' | ') + ' |');
  return ['| ' + cols.join(' | ') + ' |', '| ' + cols.map(() => '---').join(' | ') + ' |', ...body].join('\n');
};

globalThis.csv = {
  /** Parses CSV text. header=true → array of objects (numbers converted), else array of arrays. */
  parse(text, opts) {
    const o = Object.assign({ header: true, delimiter: '', numbers: true }, opts || {});
    const src = String(text).replace(/^\uFEFF/, '');
    const d = o.delimiter || (src.split('\n', 1)[0].split('\t').length > src.split('\n', 1)[0].split(',').length ? '\t' : src.split('\n', 1)[0].includes(';') && !src.split('\n', 1)[0].includes(',') ? ';' : ',');
    const rows = []; let row = []; let field = ''; let q = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (q) {
        if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === d) { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    const conv = (v) => { if (!o.numbers) return v; const t = v.trim(); if (t !== '' && /^-?[\d,]*\.?\d+(e[-+]?\d+)?$/i.test(t)) { const n = Number(t.replace(/,/g, '')); if (Number.isFinite(n)) return n; } return v; };
    if (!o.header) return rows.map((r) => r.map(conv));
    const [head, ...rest] = rows;
    if (!head) return [];
    return rest.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), conv(r[i] === undefined ? '' : r[i])])));
  },
  /** Array of objects (or arrays) → CSV text. */
  stringify(rows, columns) {
    if (!Array.isArray(rows) || !rows.length) return '';
    const isObj = rows[0] !== null && typeof rows[0] === 'object' && !Array.isArray(rows[0]);
    const cols = columns || (isObj ? [...new Set(rows.flatMap((r) => Object.keys(r || {})))] : null);
    const esc = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const lines = rows.map((r) => (cols ? cols.map((c) => esc(isObj ? r[c] : r[cols.indexOf(c)])) : r.map(esc)).join(','));
    return (cols ? [cols.map(esc).join(',')] : []).concat(lines).join('\n');
  },
};

globalThis.sum = (a) => a.reduce((s, x) => s + Number(x || 0), 0);
globalThis.mean = (a) => (a.length ? sum(a) / a.length : NaN);
globalThis.median = (a) => { const s = [...a].map(Number).sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
globalThis.round = (x, d = 2) => { const f = Math.pow(10, d); return Math.round((x + Number.EPSILON) * f) / f; };
globalThis.range = (a, b, step = 1) => { if (b === undefined) { b = a; a = 0; } const out = []; for (let i = a; step > 0 ? i < b : i > b; i += step) out.push(i); return out; };
/** ₹1,23,45,678.90 — Indian digit grouping. */
globalThis.inr = (n, d = 2) => {
  const neg = n < 0; const [i, f] = Math.abs(n).toFixed(d).split('.');
  const last3 = i.slice(-3); const rest = i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (neg ? '-' : '') + '₹' + (rest ? rest + ',' + last3 : last3) + (f ? '.' + f : '');
};

/** Creates a downloadable CSV artifact from rows (array of objects) or CSV text. */
globalThis.emitCsv = (title, rows) => { __emit('csv', String(title || 'Data'), typeof rows === 'string' ? rows : csv.stringify(rows)); return 'CSV artifact created'; };
/**
 * Creates a chart artifact the app renders. spec: { type: 'bar'|'line'|'area'|'pie'|'scatter', title, x?: { label },
 * y?: { label, unit }, series: [{ name, data: [{ x, y }] }] }.
 */
globalThis.emitChart = (spec) => {
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.series)) throw new Error('emitChart needs { type, title, series: [{ name, data: [{ x, y }] }] }');
  const s = Object.assign({ type: 'bar' }, spec);
  __emit('chart', String(s.title || 'Chart'), JSON.stringify(s));
  return 'Chart artifact created';
};
`
