// Shared by the popup, the page for multiple pages and the background.
const LABEL = { error: 'Error', warning: 'Warning', info: 'Info' };
const MODE = { source: 'Page source', dom: 'Rendered page' };
const MAX_ROWS = 500;

const levelOf = (m) => (m.type !== 'info' ? 'error' : m.subType === 'warning' ? 'warning' : 'info');
const whereOf = (m) => (m.lastLine ? `Line ${m.firstLine || m.lastLine}, column ${m.firstColumn || m.lastColumn}` : '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const summary = ({ count }) => (count.error ? `This page has ${plural(count.error, 'error')}.` : 'No errors found.');
const details = (r) => `${new Date(r.time).toLocaleString()} | ${MODE[r.mode]}`;

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text; // page content is only ever inserted as text
  return el;
}

/** The checker puts code in curly quotes; show it as code instead. */
function messageText(message) {
  const parts = message.split(/\u201c([^\u201d]*)\u201d/);
  return parts.map((part, i) => (i % 2 ? element('code', '', part) : part));
}

/** The piece of HTML a message is about, or null. */
function extractOf(m) {
  if (!m.extract) return null;
  const pre = element('pre');
  const start = m.hiliteStart || 0;
  const end = start + (m.hiliteLength || 0);
  pre.append(m.extract.slice(0, start), element('mark', '', m.extract.slice(start, end)), m.extract.slice(end));
  return pre;
}

/** List items for the messages of a report. */
function messageRows(messages) {
  const rows = messages.slice(0, MAX_ROWS).map((m) => {
    const level = levelOf(m);
    const li = element('li', level);
    const head = element('div');
    head.append(element('span', 'level', LABEL[level]), ' ', ...messageText(m.message));
    li.append(head, element('div', 'where', whereOf(m)));
    const pre = extractOf(m);
    if (pre) li.append(pre);
    return li;
  });
  if (messages.length > MAX_ROWS) {
    rows.push(element('li', '', `Showing the first ${MAX_ROWS} of ${messages.length}. The downloaded report includes all of them.`));
  }
  return rows;
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const htmlDocument = (title, body) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body { max-width: 900px; margin: 32px auto; padding: 0 16px; font: 15px/1.5 system-ui, sans-serif; color: #1f2328; background: #fff; }
h1 { font-size: 24px; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; }
dt { font-weight: 600; }
dd { margin: 0; overflow-wrap: anywhere; }
ol { padding-left: 40px; }
li { padding: 12px 0; border-top: 1px solid #d9dce1; overflow-wrap: anywhere; }
li p { margin: 0; }
.error strong { color: #b3261e; }
.warning strong { color: #8a5300; }
.info strong { color: #1a5fb4; }
.where { color: #5b616b; }
pre { margin: 6px 0 0; padding: 8px 10px; background: #f3f4f6; white-space: pre-wrap; font: 13px/1.4 Consolas, monospace; }
code { font: inherit; }
mark { background: #ffe08a; }
h2 { margin-top: 40px; font-size: 19px; overflow-wrap: anywhere; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 6px 8px; border-bottom: 1px solid #d9dce1; text-align: left; overflow-wrap: anywhere; }
</style>
</head>
<body>
${body}
</body>
</html>
`;

function reportBody(report) {
  const items = report.messages.map((m) => {
    const level = levelOf(m);
    const where = whereOf(m);
    let code = '';
    if (m.extract) {
      const start = m.hiliteStart || 0;
      const end = start + (m.hiliteLength || 0);
      const [before, marked, after] = [m.extract.slice(0, start), m.extract.slice(start, end), m.extract.slice(end)].map(escapeHtml);
      code = `\n<pre><code>${before}<mark>${marked}</mark>${after}</code></pre>`;
    }
    return `<li class="${level}">
<p><strong>${LABEL[level]}:</strong> ${escapeHtml(m.message)}</p>${where ? `\n<p class="where">${where}</p>` : ''}${code}
</li>`;
  });
  const { error, warning, info } = report.count;
  return `<dl>
<dt>Page</dt><dd>${escapeHtml(report.url)}</dd>
${report.title ? `<dt>Title</dt><dd>${escapeHtml(report.title)}</dd>\n` : ''}<dt>Checked</dt><dd>${escapeHtml(new Date(report.time).toLocaleString())}</dd>
<dt>Source</dt><dd>${MODE[report.mode]}</dd>
<dt>Result</dt><dd>${plural(error, 'error')}, ${plural(warning, 'warning')}, ${info} info</dd>
</dl>
${items.length ? `<ol>\n${items.join('\n')}\n</ol>` : '<p>No problems found.</p>'}`;
}

/** One report as a standalone HTML document. */
const reportHtml = (report) =>
  htmlDocument(`HTML validation report: ${report.url}`, `<h1>HTML validation report</h1>\n${reportBody(report)}`);

/** Several pages in one document. Each page is { url, report } or { url, error }. */
function combinedHtml(pages) {
  const rows = pages.map(({ url, report, error }, i) =>
    report
      ? `<tr><td><a href="#page-${i + 1}">${escapeHtml(report.url)}</a></td><td>${report.count.error}</td><td>${report.count.warning}</td><td>${report.count.info}</td></tr>`
      : `<tr><td>${escapeHtml(url)}</td><td colspan="3">Not checked: ${escapeHtml(error)}</td></tr>`
  );
  const sections = pages.map(({ report }, i) => (report ? `<h2 id="page-${i + 1}">${escapeHtml(report.url)}</h2>\n${reportBody(report)}` : ''));
  return htmlDocument(
    `HTML validation report: ${plural(pages.length, 'page')}`,
    `<h1>HTML validation report: ${plural(pages.length, 'page')}</h1>
<table>
<thead><tr><th>Page</th><th>Errors</th><th>Warnings</th><th>Info</th></tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>
${sections.filter(Boolean).join('\n')}`
  );
}

function reportName({ url, time }) {
  const page = url.replace(/^[a-z]+:\/+/i, '').replace(/[?#].*/, '').replace(/[^a-z0-9.-]+/gi, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  const d = new Date(time);
  const two = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
  return `html-report-${page || 'page'}-${stamp}.html`;
}

/** Downloads a URL and waits until the file is complete. */
async function download(url, filename) {
  const id = await chrome.downloads.download({ url, filename });
  for (;;) {
    const [item] = await chrome.downloads.search({ id });
    if (!item) throw new Error('Chrome removed the download.');
    if (item.state === 'complete') return { id, path: item.filename };
    if (item.state === 'interrupted') throw new Error(item.error === 'USER_CANCELED' ? 'It was canceled.' : item.error);
    await new Promise((r) => setTimeout(r, 100));
  }
}
