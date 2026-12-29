// Runs the analysis and stores the history, so both finish even if the popup closes.
importScripts('report.js');

const HOST = 'com.local.vnu_validator';
const MAX_HISTORY = 300;
const PAGE_TIMEOUT = 25000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pending = new Map(); // id -> { parts, resolve }
const running = new Map(); // tab id -> { url, mode, promise }
let port;
let nextId = 1;

function connect() {
  if (port) return port;
  const p = chrome.runtime.connectNative(HOST);
  port = p;
  p.onMessage.addListener(({ id, part, last }) => {
    const request = pending.get(id);
    if (!request) return;
    request.parts.push(part);
    if (!last) return;
    pending.delete(id);
    request.resolve(JSON.parse(request.parts.join('')));
  });
  p.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message || 'The helper stopped.';
    if (port === p) port = undefined;
    const setup = /not found|forbidden/i.test(reason);
    for (const { resolve } of pending.values()) resolve({ error: reason, setup });
    pending.clear();
  });
  return p;
}

function check(html) {
  return new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, { parts: [], resolve });
    try {
      connect().postMessage({ id, html });
    } catch (e) {
      pending.delete(id);
      resolve({ error: e.message });
    }
  });
}

// Runs inside the page.
async function readPage(mode) {
  if (mode === 'dom') {
    const { doctype } = document;
    return { html: (doctype ? new XMLSerializer().serializeToString(doctype) + '\n' : '') + document.documentElement.outerHTML };
  }
  try {
    const res = await fetch(location.href, { credentials: 'same-origin' });
    return { html: new TextDecoder(document.characterSet).decode(await res.arrayBuffer()) };
  } catch (e) {
    return { error: e.message };
  }
}

async function getHtml(tabId, mode) {
  let injected;
  try {
    [injected] = await chrome.scripting.executeScript({ target: { tabId }, func: readPage, args: [mode] });
  } catch (e) {
    throw new Error(`Chrome does not let extensions read this page.\n${e.message}`);
  }
  if (!injected.result || injected.result.error) {
    throw new Error(`The page source could not be downloaded (${injected.result?.error || 'no answer'}). Try "Rendered page".`);
  }
  return injected.result.html;
}

// History: "history" is the list, newest first; each report's messages are under "report:<id>".
let queue = Promise.resolve();
function changeHistory(change) {
  const result = queue.then(async () => {
    const { history = [] } = await chrome.storage.local.get('history');
    return change(history);
  });
  queue = result.catch(() => {}); // one change at a time, so none is lost
  return result;
}

const saveReport = ({ messages, ...entry }) =>
  changeHistory(async (history) => {
    const all = [entry, ...history];
    await chrome.storage.local.set({ [`report:${entry.id}`]: messages, history: all.slice(0, MAX_HISTORY) });
    await chrome.storage.local.remove(all.slice(MAX_HISTORY).map((h) => `report:${h.id}`));
  });

const deleteReports = (id) =>
  changeHistory(async (history) => {
    const gone = history.filter((h) => id === undefined || h.id === id);
    await chrome.storage.local.set({ history: history.filter((h) => !gone.includes(h)) });
    await chrome.storage.local.remove(gone.map((h) => `report:${h.id}`));
  });

async function setBadge(tabId, errors) {
  if (tabId === undefined) return; // not a page the user has open
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: errors ? '#b3261e' : '#1b7f3b' });
    await chrome.action.setBadgeText({ tabId, text: errors > 999 ? '999+' : errors ? String(errors) : 'OK' });
  } catch {} // the tab was closed
}

async function analyze({ tabId, url, title, incognito, mode, html }) {
  try {
    const answer = await check(html ?? (await getHtml(tabId, mode)));
    if (answer.setup) throw new Error(`The helper is not installed. Run install.bat, then try again.\n(${answer.error})`);
    if (answer.error) throw new Error(answer.error);
    const count = { error: 0, warning: 0, info: 0 };
    for (const m of answer.messages) count[levelOf(m)]++;
    const report = { id: crypto.randomUUID(), url, title, mode, time: Date.now(), count, messages: answer.messages };
    await setBadge(tabId, count.error);
    if (incognito) return { report, note: 'Not saved to history (Incognito window).' };
    try {
      await saveReport(report);
      return { report, note: 'Saved to history.' };
    } catch (e) {
      return { report, note: `Could not be saved to history: ${e.message}` };
    }
  } catch (e) {
    return { error: e.message };
  }
}

/** Downloads a page the user listed. They have granted access to its site. */
async function fetchPage(url) {
  let res;
  let bytes;
  try {
    res = await fetch(url, { credentials: 'include', cache: 'no-cache', signal: AbortSignal.timeout(PAGE_TIMEOUT) });
    bytes = await res.arrayBuffer();
  } catch (e) {
    throw new Error(e.name === 'TimeoutError' ? 'The page took too long to load.' : `The page could not be downloaded (${e.message}).`);
  }
  if (!res.ok) throw new Error(`The server answered with HTTP ${res.status}.`);
  const type = res.headers.get('content-type') || '';
  if (type && !/html/i.test(type)) throw new Error(`This is not an HTML page (${type}).`);
  const start = new TextDecoder('latin1').decode(bytes.slice(0, 1024));
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] || /<meta[^>]+charset=["']?([\w-]+)/i.exec(start)?.[1];
  let decoder;
  try {
    decoder = new TextDecoder(charset || 'utf-8');
  } catch {
    decoder = new TextDecoder(); // unknown name
  }
  return { url: res.url, html: decoder.decode(bytes) };
}

/** Opens a page in a background tab to run its JavaScript, reads it and closes the tab. */
async function renderPage(url) {
  const { id: tabId } = await chrome.tabs.create({ url, active: false });
  try {
    const deadline = Date.now() + PAGE_TIMEOUT;
    while ((await chrome.tabs.get(tabId)).status !== 'complete' && Date.now() < deadline) await sleep(200);
    await sleep(1000); // scripts often add content just after loading
    const html = await getHtml(tabId, 'dom');
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({
        url: location.href,
        title: document.title,
        type: document.contentType,
        status: performance.getEntriesByType('navigation')[0]?.responseStatus,
      }),
    });
    const { url: finalUrl, title, type, status } = result;
    if (status >= 400) throw new Error(`The server answered with HTTP ${status}.`);
    if (!/html/i.test(type)) throw new Error(`This is not an HTML page (${type}).`);
    return { url: finalUrl, title, html };
  } finally {
    await chrome.tabs.remove(tabId).catch(() => {}); // already closed
  }
}

async function analyzeUrl({ url, mode }) {
  try {
    const page = await (mode === 'dom' ? renderPage(url) : fetchPage(url));
    return await analyze({ title: '', ...page, mode });
  } catch (e) {
    return { error: e.message };
  }
}

const handlers = {
  analyzeUrl,
  analyze(message) {
    const { tabId, url, mode } = message;
    const run = { url, mode, promise: analyze(message) };
    running.set(tabId, run);
    run.promise.then(() => running.get(tabId) === run && running.delete(tabId));
    return run.promise;
  },
  // Lets a reopened popup find an analysis that is still going, and then wait for it.
  async running({ tabId }) {
    const run = running.get(tabId);
    return run ? { url: run.url, mode: run.mode } : null;
  },
  wait: async ({ tabId }) => running.get(tabId)?.promise ?? null,
  async download({ name, html }) {
    // Service workers cannot create blob: URLs.
    const bytes = new TextEncoder().encode(html);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return download(`data:text/html;charset=utf-8;base64,${btoa(binary)}`, name);
  },
  showFile: async ({ id }) => chrome.downloads.show(id),
  delete: async ({ id }) => deleteReports(id),
  clear: async () => deleteReports(),
};

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handler = handlers[message.type];
  if (!handler) return;
  handler(message).then((r) => sendResponse(r ?? null), (e) => sendResponse({ error: e.message }));
  return true; // answered later
});
