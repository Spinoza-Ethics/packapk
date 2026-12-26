'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const PAYLOAD_VERSION = '__PAYLOAD_VERSION__';
const PAYLOAD_KEY = '__PAYLOAD_KEY__';
const MAGIC = 'PAPK1';

function log(msg) {
  console.log(msg);
}

function warn(msg) {
  console.error(msg);
}

function dataDir() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'PackAPK');
  }
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Caches', 'PackAPK');
  return path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'packapk');
}

function openBrowser(url) {
  if (process.env.PACKAPK_NO_BROWSER === '1') return;
  try {
    let child;
    if (process.platform === 'win32') {
      child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {});
    child.unref();
  } catch {
    // opening the browser is best-effort
  }
}

function probe(url) {
  return new Promise((resolve) => {
    const req = http.get(url + '/api/builds', { timeout: 700 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function choosePort() {
  const configured = Number(process.env.PORT);
  if (Number.isInteger(configured) && configured > 0 && configured < 65536) return configured;
  for (let port = 3000; port <= 3020; port++) {
    if (await isPortFree(port)) return port;
  }
  return 3000;
}

function safeJoin(root, rel) {
  const full = path.resolve(root, rel);
  if (!full.startsWith(root + path.sep)) throw new Error('Unsafe path in payload: ' + rel);
  return full;
}

function extractPayload(archive, dest) {
  if (archive.length < 12 || archive.subarray(0, 5).toString('ascii') !== MAGIC) {
    throw new Error('The embedded payload is damaged.');
  }
  const headerLength = archive.readUInt32LE(8);
  const header = JSON.parse(archive.subarray(12, 12 + headerLength).toString('utf8'));
  log('First run: unpacking ' + header.files.length + ' files (this only happens once)...');
  let offset = 12 + headerLength;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of header.files) {
    const stored = archive.subarray(offset, offset + entry.c);
    offset += entry.c;
    const data = entry.z ? zlib.inflateRawSync(stored) : stored;
    const target = safeJoin(dest, entry.p);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    if (process.platform !== 'win32' && entry.m & 0o111) {
      try {
        fs.chmodSync(target, entry.m & 0o777);
      } catch {
        // ignore permission errors
      }
    }
  }
}

async function ensureRuntime() {
  const root = path.join(dataDir(), 'runtime-' + PAYLOAD_VERSION);
  const marker = path.join(root, '.ready');
  if (fs.existsSync(marker)) return root;

  const sea = require('node:sea');
  const archive = Buffer.from(sea.getAsset(PAYLOAD_KEY));
  const tmp = root + '.tmp-' + process.pid;
  fs.rmSync(tmp, { recursive: true, force: true });
  try {
    extractPayload(archive, tmp);
    fs.writeFileSync(path.join(tmp, '.ready'), PAYLOAD_VERSION);
    fs.mkdirSync(path.dirname(root), { recursive: true });
    try {
      fs.renameSync(tmp, root);
    } catch (err) {
      if (fs.existsSync(marker)) {
        fs.rmSync(tmp, { recursive: true, force: true });
        return root;
      }
      fs.rmSync(root, { recursive: true, force: true });
      fs.renameSync(tmp, root);
    }
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
  return root;
}

async function main() {
  const configured = Number(process.env.PORT);
  const candidates =
    Number.isInteger(configured) && configured > 0 && configured < 65536
      ? [configured]
      : Array.from({ length: 21 }, (_, i) => 3000 + i);
  for (const port of candidates) {
    if (await probe('http://localhost:' + port)) {
      log('PackAPK is already running at http://localhost:' + port);
      openBrowser('http://localhost:' + port);
      return;
    }
  }

  const port = await choosePort();
  const runtimeDir = await ensureRuntime();
  process.chdir(runtimeDir);
  process.env.NODE_ENV = 'production';
  process.env.PORT = String(port);

  await import(pathToFileURL(path.join(runtimeDir, 'server.mjs')).href);

  const url = 'http://localhost:' + port;
  for (let i = 0; i < 100; i++) {
    if (await probe(url)) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  log('');
  log('PackAPK is ready at ' + url);
  log('Keep this window open while you use PackAPK. Close it to stop the server.');
  openBrowser(url);
}

main().catch((err) => {
  warn('');
  warn('PackAPK could not start: ' + (err && err.stack ? err.stack : err));
  warn('');
  warn('Try closing any other PackAPK windows and start it again.');
  process.exitCode = 1;
});
