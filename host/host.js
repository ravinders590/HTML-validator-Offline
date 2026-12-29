'use strict';
// Native messaging host: Chrome starts it and exchanges length-prefixed JSON over stdin/stdout.
// Nothing else may be written to stdout.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Checker } = require('./checker');
const { findJava } = require('./java');

const IDLE_MS = 10 * 60 * 1000; // free the memory when unused
const PART = 200000; // characters; Chrome accepts at most 1 MB per message

function redHatJava() {
  const dir = path.join(os.homedir(), '.vscode', 'extensions');
  try {
    const name = fs.readdirSync(dir).filter((n) => n.startsWith('redhat.java-')).sort().pop();
    return name && path.join(dir, name);
  } catch {
    return undefined;
  }
}

const checker = new Checker(async () => ({
  java: await findJava(process.env.VNU_JAVA, { javaExtensionPath: redHatJava() }),
  jar: path.join(__dirname, 'vnu.jar'),
  javaArgs: ['-Xmx512m'],
}));

function quit() {
  checker.stop();
  process.exit(0);
}

function send(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]));
}

function reply(id, result) {
  const json = JSON.stringify(result);
  for (let i = 0; i < json.length; i += PART) {
    send({ id, part: json.slice(i, i + PART), last: i + PART >= json.length });
  }
}

let active = 0;
let idle;
async function handle({ id, html }) {
  clearTimeout(idle);
  active++;
  try {
    reply(id, { messages: await checker.check(String(html), 'text/html') });
  } catch (e) {
    reply(id, { error: e.message });
  } finally {
    if (!--active) idle = setTimeout(quit, IDLE_MS);
  }
}

let chunks = [];
let size = 0;
process.stdin.on('data', (chunk) => {
  chunks.push(chunk);
  size += chunk.length;
  for (;;) {
    if (size < 4) return;
    if (chunks[0].length < 4) chunks = [Buffer.concat(chunks)];
    const length = chunks[0].readUInt32LE(0);
    if (size < 4 + length) return;
    const all = Buffer.concat(chunks);
    const rest = all.subarray(4 + length);
    chunks = rest.length ? [rest] : [];
    size = rest.length;
    handle(JSON.parse(all.toString('utf8', 4, 4 + length)));
  }
});
process.stdin.on('end', quit); // Chrome closed the connection
process.stdin.on('error', quit);
process.stdout.on('error', quit);
