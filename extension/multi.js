const $ = (id) => document.getElementById(id);
const MAX_PAGES = 100;
const AT_ONCE = 3;

let pages = []; // { url, state: 'waiting' | 'running' | 'done', report, note, error, row }
let stopped = false;
let downloadId;

/** Splits the text into usable, unique URLs and the lines that are not URLs. */
function parseUrls(text) {
  const urls = new Set();
  const invalid = [];
  for (const line of text.split(/\s+/).filter(Boolean)) {
    const local = /^(localhost|127\.|\[::1\])/i.test(line);
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(line) ? line : `${local ? 'http' : 'https'}://${line}`);
      if (!/^https?:$/.test(url.protocol)) throw new Error('unsupported');
      url.hash = '';
      urls.add(url.href);
    } catch {
      invalid.push(line);
    }
  }
  return { urls: [...urls], invalid };
}

function addUrls(more) {
  const lines = $('urls').value.split('\n').map((l) => l.trim()).filter(Boolean);
  const known = new Set(parseUrls(lines.join('\n')).urls);
  for (const url of parseUrls(more.join('\n')).urls) if (!known.has(url)) lines.push(url);
  $('urls').value = lines.join('\n');
  renderUrlCount();
}

const LEVELS = Object.keys(LABEL); // most serious first
const stateOf = ({ report, error }) => (error ? 'failed' : !report ? 'waiting' : report.count.error ? 'errors' : 'ok');

/** Messages with the same text belong together: most pages repeat a few problems many times. */
function groupRows(messages) {
  const groups = new Map();
  for (const m of messages) {
    const key = `${levelOf(m)} ${m.message}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  const rank = ([m]) => LEVELS.indexOf(levelOf(m));
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || b.length - a.length).map((group) => {
    const [first] = group;
    const level = levelOf(first);
    const li = element('li', level);
    const head = element('div', 'message');
    const text = element('span', 'text');
    text.append(...messageText(first.message));
    head.append(element('span', 'level', LABEL[level]), text);
    li.append(head);
    if (group.length === 1) {
      li.append(...placeOf(first));
      return li;
    }
    head.append(element('span', 'times', `${group.length} times`));
    const places = element('details', 'places');
    const list = element('ol');
    places.append(element('summary', '', `Show all ${group.length} places`), list);
    places.addEventListener('toggle', () => {
      if (!places.open || list.children.length) return;
      for (const m of group) {
        const place = element('li');
        place.append(...placeOf(m));
        list.append(place);
      }
    });
    li.append(places);
    return li;
  });
}

const placeOf = (m) => [whereOf(m) && element('div', 'where', whereOf(m)), extractOf(m)].filter(Boolean);

function renderRow(page) {
  const { url, state, report, note, error, row } = page;
  row.className = stateOf(page);
  const { host, pathname, search } = new URL(url);
  const name = element('span', 'name');
  name.append(element('span', 'path', pathname + search), element('span', 'where', host));
  if (error) name.append(element('span', 'problem', error));
  if (report && report.url !== url) name.append(element('span', 'where', `Redirected to ${report.url}`));
  if (note && note !== 'Saved to history.') name.append(element('span', 'where', note));

  const result = element('span', 'result');
  if (report) {
    if (!report.count.error) result.append(element('span', 'pill ok', 'No errors'));
    for (const level of LEVELS) {
      const n = report.count[level];
      if (n) result.append(element('span', `pill ${level}`, level === 'info' ? `${n} info` : plural(n, level)));
    }
  } else {
    result.append(element('span', 'pill', error ? 'Not checked' : state === 'running' ? 'Analyzing...' : 'Waiting'));
  }

  if (!report?.messages.length) {
    const line = element('div', 'line');
    line.append(name, result);
    row.replaceChildren(line);
    return;
  }
  const box = element('details');
  const line = element('summary', 'line');
  line.append(name, result);
  const body = element('div', 'body');
  box.append(line, body);
  box.addEventListener('toggle', () => {
    if (!box.open || body.children.length) return;
    const link = element('a', '', 'Open page');
    link.href = report.url;
    link.target = '_blank';
    link.rel = 'noreferrer';
    const list = element('ol');
    list.append(...groupRows(report.messages));
    body.append(link, list);
  });
  row.replaceChildren(box);
}

/** Shows the pages that match the filters, in the chosen order. */
function renderList() {
  const filter = document.querySelector('#filter input:checked').value;
  const text = $('find').value.trim().toLowerCase();
  const order = [...pages];
  if ($('sort').value === 'errors') {
    const score = ({ report, error }) => (error ? [Infinity, 0] : [report.count.error, report.count.warning]);
    order.sort((a, b) => {
      const [x, y] = [score(a), score(b)];
      return (x[0] === y[0] ? 0 : y[0] - x[0]) || y[1] - x[1];
    });
  }
  let shown = 0;
  for (const page of order) {
    const visible = (filter === 'all' || stateOf(page) === filter) && page.url.toLowerCase().includes(text);
    page.row.hidden = !visible;
    if (visible) shown++;
  }
  $('pages').append(...order.map((p) => p.row));
  $('none').hidden = shown > 0;
}

function renderStatus(running) {
  const finished = pages.filter((p) => p.state === 'done');
  const checked = finished.filter((p) => p.report);
  const failed = finished.length - checked.length;
  const parts = [running ? `Analyzing... ${finished.length} of ${pages.length} done.` : `Checked ${checked.length} of ${plural(pages.length, 'page')}.`];
  if (failed) parts.push(`${plural(failed, 'page')} could not be checked.`);
  if (!running && checked.length) parts.push('Reports are in History.');
  $('status').textContent = parts.join(' ');

  $('results').hidden = false;
  $('progress').hidden = !running;
  $('progress').max = pages.length;
  $('progress').value = finished.length;
  for (const level of LEVELS) $(`n-${level}`).textContent = checked.reduce((n, p) => n + p.report.count[level], 0);
  $('n-pages').textContent = checked.length;
  $('download').hidden = running || !checked.length;
  $('tools').hidden = running;
  if (running) return;
  for (const input of document.querySelectorAll('#filter input')) {
    const n = input.value === 'all' ? pages.length : pages.filter((p) => stateOf(p) === input.value).length;
    input.parentElement.querySelector('b').textContent = n;
  }
  renderList();
}

function renderUrlCount() {
  const lines = $('urls').value.split(/\s+/).filter(Boolean).length;
  const { urls, invalid } = parseUrls($('urls').value);
  const repeated = lines - urls.length - invalid.length;
  $('url-count').textContent = plural(urls.length, 'page') + (repeated ? `, ${plural(repeated, 'duplicate')} ignored` : '');
}

function setBusy(busy) {
  for (const id of ['urls', 'mode', 'add-tabs', 'analyze-all']) $(id).disabled = busy;
  $('stop').hidden = !busy;
}

async function analyzeAll() {
  const { urls, invalid } = parseUrls($('urls').value);
  let problem = '';
  if (invalid.length) problem = `These are not web addresses: ${invalid.join(', ')}`;
  else if (!urls.length) problem = 'Enter at least one URL.';
  else if (urls.length > MAX_PAGES) problem = `There are ${urls.length} URLs. Up to ${MAX_PAGES} can be analyzed at once.`;
  if (problem) {
    $('input').open = true;
    $('status').textContent = problem;
    return;
  }
  // Must come first: Chrome only shows its prompt directly after a click.
  const origins = [...new Set(urls.map((u) => `${new URL(u).protocol}//${new URL(u).hostname}/*`))];
  let granted;
  try {
    granted = await chrome.permissions.request({ origins });
  } catch (e) {
    $('status').textContent = e.message;
    return;
  }
  if (!granted) {
    $('status').textContent = 'Chrome needs your permission to read these sites. Click "Analyze all" again and choose Allow.';
    return;
  }

  stopped = false;
  setBusy(true);
  $('downloaded').hidden = true;
  $('none').hidden = true;
  $('input').open = false; // leaves the room to the results
  document.querySelector('#filter input').checked = true;
  $('find').value = '';
  chrome.storage.local.set({ urls }).catch(() => {}); // only a convenience for the next visit
  const mode = $('mode').value;
  pages = urls.map((url) => ({ url, state: 'waiting', row: element('li') }));
  $('pages').replaceChildren(...pages.map((p) => p.row));
  pages.forEach(renderRow);
  renderStatus(true);

  const queue = [...pages];
  const worker = async () => {
    for (let page; !stopped && (page = queue.shift()); ) {
      page.state = 'running';
      renderRow(page);
      let answer;
      try {
        answer = await chrome.runtime.sendMessage({ type: 'analyzeUrl', url: page.url, mode });
      } catch (e) {
        answer = { error: e.message };
      }
      Object.assign(page, answer, { state: 'done' });
      renderRow(page);
      renderStatus(true);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  for (const page of queue) {
    Object.assign(page, { state: 'done', error: 'Stopped.' });
    renderRow(page);
  }
  setBusy(false);
  renderStatus(false);
}

$('analyze-all').addEventListener('click', analyzeAll);
$('urls').addEventListener('input', renderUrlCount);
$('tools').addEventListener('input', renderList);
$('stop').addEventListener('click', () => {
  stopped = true;
  $('status').textContent = 'Stopping after the pages in progress...';
});
$('add-tabs').addEventListener('click', async () => {
  // Without this permission Chrome hides the addresses of tabs.
  if (!(await chrome.permissions.request({ permissions: ['tabs'] }))) {
    $('status').textContent = 'Chrome needs your permission to see the addresses of open tabs.';
    return;
  }
  const tabs = await chrome.tabs.query({});
  addUrls(tabs.filter((t) => !t.incognito && /^https?:/.test(t.url || '')).map((t) => t.url));
});
$('download').addEventListener('click', async () => {
  $('download').disabled = true;
  const blob = URL.createObjectURL(new Blob([combinedHtml(pages)], { type: 'text/html' }));
  try {
    const file = await download(blob, reportName({ url: `${pages.length}-pages`, time: Date.now() }));
    downloadId = file.id;
    $('download-info').textContent = `Report saved: ${file.path}`;
    $('show-file').hidden = false;
  } catch (e) {
    $('download-info').textContent = `The report could not be downloaded: ${e.message}`;
    $('show-file').hidden = true;
  }
  URL.revokeObjectURL(blob);
  $('downloaded').hidden = false;
  $('download').disabled = false;
});
$('show-file').addEventListener('click', () => chrome.downloads.show(downloadId));

(async () => {
  const { urls = [] } = await chrome.storage.local.get('urls');
  addUrls([...urls, ...new URLSearchParams(location.search).getAll('add')]);
})();
