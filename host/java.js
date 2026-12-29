'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const MIN_JAVA = 17;
const EXE = process.platform === 'win32' ? 'java.exe' : 'java';

const subdirs = (dir) => {
  try {
    return fs.readdirSync(dir).sort().reverse().map((n) => path.join(dir, n));
  } catch {
    return [];
  }
};

/** Accepts a java executable or a Java home directory. */
function toExecutable(p) {
  try {
    return fs.statSync(p).isDirectory() ? path.join(p, 'bin', EXE) : p;
  } catch {
    return p;
  }
}

function candidates({ javaExtensionPath, homes = [] } = {}) {
  const list = homes.filter(Boolean);
  if (process.env.JAVA_HOME) list.push(process.env.JAVA_HOME);
  list.push(EXE); // on PATH
  // The Red Hat Java extension ships its own runtime.
  if (javaExtensionPath) list.push(...subdirs(path.join(javaExtensionPath, 'jre')));
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) {
      if (!base) continue;
      for (const vendor of ['Eclipse Adoptium', 'Java', 'Microsoft', 'Amazon Corretto', 'Zulu']) list.push(...subdirs(path.join(base, vendor)));
    }
  } else if (process.platform === 'darwin') {
    list.push(...subdirs('/Library/Java/JavaVirtualMachines').map((d) => path.join(d, 'Contents', 'Home')));
  } else {
    list.push(...subdirs('/usr/lib/jvm'));
  }
  return [...new Set(list.map(toExecutable))];
}

/** Major version of a java executable, or 0 if it cannot be run. */
function majorVersion(exe) {
  return new Promise((resolve) => {
    execFile(exe, ['-version'], { timeout: 15000, windowsHide: true }, (err, stdout, stderr) => {
      const m = !err && /version "(\d+)(?:\.(\d+))?/.exec(stderr + stdout);
      resolve(m ? Number(m[1] === '1' ? m[2] : m[1]) : 0);
    });
  });
}

async function findJava(configured, options) {
  if (configured) {
    const exe = toExecutable(configured);
    const v = await majorVersion(exe);
    if (v >= MIN_JAVA) return exe;
    throw new Error(v ? `VNU_JAVA is Java ${v}; Java ${MIN_JAVA} or newer is required.` : `VNU_JAVA cannot be run: ${exe}`);
  }
  for (const exe of candidates(options)) {
    if (path.isAbsolute(exe) && !fs.existsSync(exe)) continue;
    if ((await majorVersion(exe)) >= MIN_JAVA) return exe;
  }
  throw new Error(`Java ${MIN_JAVA} or newer was not found. Install it or set the VNU_JAVA environment variable.`);
}

module.exports = { findJava };
