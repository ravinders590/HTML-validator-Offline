const $ = (id) => document.getElementById(id);

let tab;
let view = 'page'; // 'page', 'history' or 'saved'
let current = { status: '' }; // what the "Current page" view shows: { status, report }
let downloadId; // the last downloaded report
let saved; // the opened history entry: { status, report }

const shownReport = () => (view === 'saved' ? saved : current).report;

function renderMessages() {
  const messages = shownReport()?.messages || [];
  const levels = new Set([...document.querySelectorAll('#tools input:checked')].map((i) => i.value));
  const visible = messages.filter((m) => levels.has(levelOf(m)));
  $('list').replaceChildren(...messageRows(visible));
}

function render() {
  $('page-view').hidden = view !== 'page';
  $('history-view').hidden = view !== 'history';
  $('report-view').hidden = view === 'history';
  $('saved').hidden = view !== 'saved';
  $('show-page').setAttribute('aria-pressed', view === 'page');
  $('show-history').setAttribute('aria-pressed', view !== 'page');
  if (view === 'history') return;
  const { status, report } = view === 'saved' ? saved : current;
  $('status').textContent = status;
  if (view === 'saved') $('saved-info').textContent = `${report.url}\n${details(report)}`;
  $('tools').hidden = !report;
  $('downloaded').hidden = true;
  for (const level in LABEL) $(`n-${level}`).textContent = report?.count[level] ?? 0;
  renderMessages();
}

async function showHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  $('history-count').textContent = history.length ? plural(history.length, 'saved report') : 'No reports yet. Analyze a page to add one.';
  $('clear').hidden = !history.length;
  $('history').replaceChildren(
    ...history.map((entry) => {
      const { error, warning } = entry.count;
      const li = element('li', error ? 'error' : 'ok');
      const open = element('button', 'open');
      open.type = 'button';
      open.title = entry.url;
      const result = element('span', 'level', error ? plural(error, 'error') : 'No errors');
      const info = element('span', 'where', `${warning ? `, ${plural(warning, 'warning')}` : ''} | ${details(entry)}`);
      open.append(element('span', 'name', entry.url), result, info);
      open.addEventListener('click', () => openSaved(entry));
      const remove = element('button', '', 'Delete');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Delete the report for ${entry.url}`);
      remove.addEventListener('click', () => changeHistory({ type: 'delete', id: entry.id }));
      li.append(open, remove);
      return li;
    })
  );
  view = 'history';
  render();
}

async function openSaved(entry) {
  const key = `report:${entry.id}`;
  const { [key]: messages } = await chrome.storage.local.get(key);
  if (!messages) return showHistory(); // deleted in another window
  saved = { status: summary(entry), report: { ...entry, messages } };
  view = 'saved';
  render();
}

async function changeHistory(message) {
  const answer = await chrome.runtime.sendMessage(message);
  await showHistory();
  if (answer?.error) $('history-count').textContent = answer.error;
}

/** Shows progress until the background has the result. */
async function follow(getAnswer) {
  $('analyze').disabled = $('mode').disabled = true;
  current = { status: 'Analyzing... The first time takes a few seconds.' };
  render();
  try {
    const answer = await getAnswer();
    if (!answer) current = { status: 'The analysis has finished. See History.' };
    else if (answer.error) current = { status: answer.error };
    else current = { status: `${summary(answer.report)} ${answer.note}`, report: answer.report };
  } catch (e) {
    current = { status: e.message };
  }
  $('analyze').disabled = $('mode').disabled = false;
  if (view === 'history') await showHistory();
  else render();
}

async function readFile(url) {
  // Pages may not fetch file: URLs, extensions may once the user allows it.
  try {
    return await (await fetch(url)).text();
  } catch {
    throw new Error('To analyze local files, turn on "Allow access to file URLs" for this extension in chrome://extensions.');
  }
}

async function loadTab() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  $('url').textContent = tab?.url || 'Chrome does not share the address of this page with extensions.';
  $('analyze').disabled = !tab?.url;
}

$('analyze').addEventListener('click', () =>
  follow(async () => {
    await loadTab(); // the page may have changed since the popup opened
    $('analyze').disabled = true;
    if (!tab?.url) throw new Error('This page cannot be analyzed.');
    const mode = $('mode').value;
    const html = mode === 'source' && tab.url.startsWith('file:') ? await readFile(tab.url) : undefined;
    const { id: tabId, url, title, incognito } = tab;
    return chrome.runtime.sendMessage({ type: 'analyze', tabId, url, title, incognito, mode, html });
  })
);
$('show-page').addEventListener('click', () => {
  view = 'page';
  render();
});
$('show-multi').addEventListener('click', async () => {
  const add = tab?.url && !tab.incognito ? `?add=${encodeURIComponent(tab.url)}` : '';
  await chrome.tabs.create({ url: `multi.html${add}` });
  window.close();
});
$('show-history').addEventListener('click', showHistory);
$('back').addEventListener('click', showHistory);
$('clear').addEventListener('click', () => {
  if (confirm('Delete all saved reports?')) changeHistory({ type: 'clear' });
});
$('tools').addEventListener('change', renderMessages);
$('copy').addEventListener('click', async () => {
  const report = shownReport();
  const lines = report.messages.map((m) => [LABEL[levelOf(m)], whereOf(m), m.message].filter(Boolean).join(' | '));
  await navigator.clipboard.writeText([report.url, details(report), summary(report), ...lines].join('\n'));
  $('copy').textContent = 'Copied';
  setTimeout(() => ($('copy').textContent = 'Copy report'), 1500);
});
$('download').addEventListener('click', async () => {
  const report = shownReport();
  $('download').disabled = true;
  $('download').textContent = 'Downloading...';
  let answer;
  try {
    answer = await chrome.runtime.sendMessage({ type: 'download', name: reportName(report), html: reportHtml(report) });
  } catch (e) {
    answer = { error: e.message };
  }
  $('download').disabled = false;
  $('download').textContent = 'Download report';
  if (report !== shownReport()) return; // another report was opened meanwhile
  downloadId = answer.id;
  $('download-info').textContent = answer.error ? `The report could not be downloaded: ${answer.error}` : `Report saved: ${answer.path}`;
  $('show-file').hidden = Boolean(answer.error);
  $('downloaded').hidden = false;
});
$('show-file').addEventListener('click', () => chrome.runtime.sendMessage({ type: 'showFile', id: downloadId }));

(async () => {
  await loadTab();
  if (!tab?.url) return;
  const run = await chrome.runtime.sendMessage({ type: 'running', tabId: tab.id });
  if (!run) return;
  $('mode').value = run.mode;
  follow(() => chrome.runtime.sendMessage({ type: 'wait', tabId: tab.id }));
})();
