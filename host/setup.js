'use strict';
// Registers (or with --remove, unregisters) the helper for the current Windows user.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const NAME = 'com.local.vnu_validator';
const KEYS = ['Google\\Chrome', 'Microsoft\\Edge'].map((b) => `HKCU\\Software\\${b}\\NativeMessagingHosts\\${NAME}`);
const EXTENSION_ID = 'mhcbaeifjbcaddjjplciccdbglnbolej'; // follows from "key" in extension/manifest.json
const manifest = path.join(__dirname, `${NAME}.json`);
const launcher = path.join(__dirname, 'run-host.bat');
const reg = (...args) => execFileSync('reg.exe', args, { stdio: 'pipe' });

if (process.argv.includes('--remove')) {
  for (const key of KEYS) {
    try {
      reg('delete', key, '/f');
    } catch {} // not registered
  }
  for (const f of [manifest, launcher]) fs.rmSync(f, { force: true });
  console.log('The helper is unregistered. Remove the extension itself in chrome://extensions.');
} else {
  fs.writeFileSync(launcher, `@echo off\r\nchcp 65001 >nul\r\n"${process.execPath}" "%~dp0host.js"\r\n`);
  fs.writeFileSync(
    manifest,
    JSON.stringify(
      { name: NAME, description: 'Runs vnu.jar for the Vnu HTML Validator extension', path: launcher, type: 'stdio', allowed_origins: [`chrome-extension://${EXTENSION_ID}/`] },
      null,
      2
    )
  );
  for (const key of KEYS) reg('add', key, '/ve', '/t', 'REG_SZ', '/d', manifest, '/f');
  console.log('The helper is registered for Chrome and Edge.');
}
