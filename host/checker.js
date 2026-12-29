'use strict';
const fs = require('fs');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

const HOST = '127.0.0.1';
const START_TIMEOUT = 60000;
const REQUEST_TIMEOUT = 60000;
const MAX_FILE_SIZE = 20 * 1024 * 1024;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, HOST, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const canConnect = (port) =>
  new Promise((resolve) => {
    const s = net.connect(port, HOST);
    const done = (ok) => {
      s.destroy();
      resolve(ok);
    };
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });

/**
 * Runs vnu.jar as a server bound to 127.0.0.1. It starts on first use and is reused,
 * because every start of the JVM and its schemas takes several seconds.
 */
class Checker {
  /** @param getOptions async () => ({ java, jar, javaArgs }) */
  constructor(getOptions, log = () => {}) {
    this.getOptions = getOptions;
    this.log = log;
    this.generation = 0;
    this.starting = null;
    this.child = null;
  }

  start() {
    if (!this.starting) {
      const attempt = this.launch(this.generation);
      this.starting = attempt;
      attempt.catch(() => {
        if (this.starting === attempt) this.starting = null; // allow a retry
      });
    }
    return this.starting;
  }

  async launch(generation) {
    const { java, jar, javaArgs = [] } = await this.getOptions();
    if (!fs.existsSync(jar)) throw new Error(`vnu.jar not found: ${jar}`);
    const port = await freePort();
    if (generation !== this.generation) throw new Error('The checker was stopped.');

    this.log(`Starting ${java} with ${jar} on ${HOST}:${port}`);
    const child = spawn(
      java,
      [
        ...javaArgs,
        `-Dnu.validator.servlet.bind-address=${HOST}`,
        `-Dnu.validator.servlet.max-file-size=${MAX_FILE_SIZE}`,
        '-cp', jar, 'nu.validator.servlet.Main', String(port),
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    this.child = child;
    let ended = null;
    let tail = '';
    const onData = (d) => {
      tail = (tail + d).slice(-2000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const onEnd = (reason) => {
      if (ended) return;
      ended = reason;
      this.log(`Checker ended (${reason})`);
      if (this.child === child) {
        this.child = null;
        this.starting = null; // the next request starts a new one
      }
    };
    child.once('error', (e) => onEnd(e.message));
    child.once('exit', (code, signal) => onEnd(signal || `exit code ${code}`));

    const deadline = Date.now() + START_TIMEOUT;
    while (!ended && Date.now() < deadline) {
      if (await canConnect(port)) {
        this.log('Checker ready');
        return port;
      }
      await sleep(100);
    }
    child.kill();
    if (generation !== this.generation) throw new Error('The checker was stopped.');
    throw new Error(`The checker did not start (${ended || 'timeout'}).\n${tail.trim()}`);
  }

  /** @returns the checker's list of messages */
  async check(text, contentType) {
    const port = await this.start();
    const body = Buffer.from(text, 'utf8');
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: HOST,
          port,
          path: '/?out=json',
          method: 'POST',
          agent: false,
          timeout: REQUEST_TIMEOUT,
          headers: {
            'Content-Type': `${contentType}; charset=utf-8`,
            'Content-Length': body.length,
            'User-Agent': 'vnu-html-validator', // the checker rejects requests without one
          },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('error', reject);
          res.on('end', () => {
            const out = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode !== 200) return reject(new Error(`The checker answered with HTTP ${res.statusCode}.`));
            try {
              resolve(JSON.parse(out).messages);
            } catch {
              reject(new Error(`Unexpected answer from the checker: ${out.slice(0, 200)}`));
            }
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('The checker took too long to answer.')));
      req.on('error', reject);
      req.end(body);
    });
  }

  stop() {
    this.generation++;
    const child = this.child;
    this.child = null;
    this.starting = null;
    if (child) child.kill();
  }
}

module.exports = { Checker };
