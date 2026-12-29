'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawn } = require('child_process');

test('native messaging protocol', async (t) => {
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'host', 'host.js')]);
  t.after(() => p.kill());
  const parts = {};
  const waiting = {};
  let buf = Buffer.alloc(0);
  p.stdout.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
      const n = buf.readUInt32LE(0);
      assert.ok(n < 1024 * 1024, 'below the 1 MB limit of Chrome');
      const m = JSON.parse(buf.toString('utf8', 4, 4 + n));
      buf = buf.subarray(4 + n);
      parts[m.id] = (parts[m.id] || '') + m.part;
      if (m.last) waiting[m.id](JSON.parse(parts[m.id]));
    }
  });
  const ask = (id, html) =>
    new Promise((resolve) => {
      waiting[id] = resolve;
      const b = Buffer.from(JSON.stringify({ id, html }));
      const h = Buffer.alloc(4);
      h.writeUInt32LE(b.length);
      p.stdin.write(h.subarray(0, 2)); // a split header must work too
      setTimeout(() => p.stdin.write(Buffer.concat([h.subarray(2), b])), 50);
    });
  const page = (body) => `<!DOCTYPE html><html lang="en"><head><title>é😀</title></head><body>${body}</body></html>`;
  assert.deepEqual(await ask(1, page('<p>ok</p>')), { messages: [] });
  const many = await ask(2, page('<img src="a.png">\n'.repeat(6000)));
  // The checker stops after 1000 messages; the answer still needs several parts.
  assert.equal(many.messages.length, 1001);
  assert.equal(many.messages.at(-1).message, 'Too many messages.');
  assert.ok(JSON.stringify(many).length > 200000);
  const exited = new Promise((r) => p.once('exit', r));
  p.stdin.end();
  assert.equal(await exited, 0);
});
