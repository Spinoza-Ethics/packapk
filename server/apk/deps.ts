/**
 * On-demand npm dependency resolver.
 *
 * Installs the packages a project imports into a shared, content-addressed cache with
 * `npm install --ignore-scripts` (no lifecycle scripts ever run), so uploaded apps can
 * use any registry package, not just the ones PackAPK itself depends on.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BuildError } from './errors.js';

export const SERVER_NODE_MODULES = path.resolve(process.cwd(), 'node_modules');
const cacheRoot = () => process.env.PACKAPK_NPM_CACHE_DIR || path.join(os.tmpdir(), 'packapk-npm-cache');
const MAX_CACHE_DIRS = 30;
const INSTALL_TIMEOUT_MS = Number(process.env.PACKAPK_NPM_TIMEOUT_MS) || 240_000;

/** Packages always taken from PackAPK's own node_modules so there is only one React. */
export const PINNED_TO_SERVER = new Set(['react', 'react-dom', 'scheduler']);

const PKG_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;
const RANGE_RE = /^[\w.\-^~<>=|* ]{1,64}$/;

export function packageNameOf(specifier: string): string | null {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.includes(':')) return null;
  const parts = specifier.split('/');
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  return PKG_NAME_RE.test(name) ? name : null;
}

export function isSafeRange(range: string): boolean {
  return RANGE_RE.test(range) && !/[:/]/.test(range);
}

function readVersion(dir: string, name: string): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, name, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

export function serverHasPackage(name: string): string | null {
  return readVersion(SERVER_NODE_MODULES, name);
}

type Ver = [number, number, number];
function parseVer(v: string): Ver | null {
  const m = v.trim().replace(/^[v=]+/, '').match(/^(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?/);
  if (!m) return null;
  const n = (s?: string) => (s === undefined || s === 'x' || s === '*' ? 0 : Number(s));
  return [n(m[1]), n(m[2]), n(m[3])];
}
function cmp(a: Ver, b: Ver): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** Minimal semver range check covering ^, ~, x-ranges, >=, exact, ||, and hyphen-less AND sets. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVer(version);
  if (!v) return false;
  const r = (range || '').trim();
  if (!r || r === '*' || r === 'latest' || r === 'x') return true;
  return r.split('||').some((alt) =>
    alt
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .every((part) => {
        const op = part.match(/^(\^|~|>=|<=|>|<|=)?(.*)$/)!;
        const target = parseVer(op[2]);
        if (!target) return true;
        const dots = op[2].replace(/^[v=]+/, '').split('.').filter((s) => /^\d+$/.test(s)).length;
        switch (op[1]) {
          case '^':
            if (target[0] > 0) return v[0] === target[0] && cmp(v, target) >= 0;
            if (target[1] > 0) return v[0] === 0 && v[1] === target[1] && cmp(v, target) >= 0;
            return cmp(v, target) === 0;
          case '~':
            return v[0] === target[0] && v[1] === target[1] && cmp(v, target) >= 0;
          case '>=':
            return cmp(v, target) >= 0;
          case '>':
            return cmp(v, target) > 0;
          case '<=':
            return cmp(v, target) <= 0;
          case '<':
            return cmp(v, target) < 0;
          default:
            if (dots === 1) return v[0] === target[0];
            if (dots === 2) return v[0] === target[0] && v[1] === target[1];
            return cmp(v, target) === 0;
        }
      }),
  );
}

export interface DependencyRequest {
  name: string;
  range: string; // '' = any / latest
}

export interface InstallResult {
  nodePaths: string[]; // ordered: cache first, then server
  installed: string[];
  warnings: string[];
}

export type NpmRunner = (cwd: string, timeoutMs: number) => Promise<void>;

let npmAvailable: boolean | null = null;

function killTree(pid: number | undefined) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

/** Fixed argv only: package names live in package.json, never on the command line. */
function spawnNpm(args: string[], opts: Parameters<typeof spawn>[2]) {
  if (process.platform === 'win32') {
    // npm is a .cmd shim on Windows; run it through cmd.exe explicitly (args are constants)
    return spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm', ...args], { ...opts, windowsHide: true });
  }
  return spawn('npm', args, { ...opts, windowsHide: true });
}

async function checkNpm(): Promise<boolean> {
  if (npmAvailable !== null) return npmAvailable;
  if (process.env.PACKAPK_DISABLE_NPM === '1') return (npmAvailable = false);
  npmAvailable = await new Promise<boolean>((resolve) => {
    try {
      const child = spawnNpm(['--version'], { stdio: 'ignore' });
      const t = setTimeout(() => {
        child.kill();
        resolve(false);
      }, 15_000);
      child.on('error', () => {
        clearTimeout(t);
        resolve(false);
      });
      child.on('exit', (code) => {
        clearTimeout(t);
        resolve(code === 0);
      });
    } catch {
      resolve(false);
    }
  });
  return npmAvailable;
}

/** Default runner: `npm install` with fixed arguments (package names live in package.json, never argv). */
export const defaultNpmRunner: NpmRunner = (cwd, timeoutMs) =>
  new Promise<void>((resolve, reject) => {
    const args = [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-package-lock',
      '--legacy-peer-deps',
      '--omit=dev',
      '--loglevel=error',
      '--prefer-offline',
    ];
    const child = spawnNpm(args, {
      cwd,
      env: { ...process.env, npm_config_update_notifier: 'false', NODE_ENV: 'production' },
    });
    let stderr = '';
    child.stderr?.on('data', (d) => {
      stderr = (stderr + String(d)).slice(-4000);
    });
    child.stdout?.on('data', () => {});
    const timer = setTimeout(() => {
      killTree(child.pid);
      reject(new BuildError('dependencies', 'TIMEOUT', 'Installing npm packages took too long.', {
        hint: 'Try again in a minute. Very large dependency trees may not install within the time limit.',
      }));
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else {
        const lines = stderr
          .split(/\r?\n/)
          .filter((l) => l.trim() && !/^npm (notice|warn)/i.test(l))
          .slice(0, 12);
        reject(new BuildError('dependencies', 'NPM_INSTALL', 'npm could not install the app\'s packages.', {
          details: lines,
          hint: 'Check that every package name and version in package.json exists on npmjs.com.',
        }));
      }
    });
  });

let runner: NpmRunner = defaultNpmRunner;
/** Test seam: replace the npm runner (pass null to restore the default). */
export function setNpmRunner(r: NpmRunner | null, forceAvailable?: boolean) {
  runner = r ?? defaultNpmRunner;
  npmAvailable = forceAvailable ?? (r ? true : null);
}

const inflight = new Map<string, Promise<void>>();

function pruneCache() {
  try {
    const dirs = fs
      .readdirSync(cacheRoot(), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const full = path.join(cacheRoot(), d.name);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const old of dirs.slice(MAX_CACHE_DIRS)) {
      if (!inflight.has(path.basename(old.full))) fs.rmSync(old.full, { recursive: true, force: true });
    }
  } catch {
    // ignore
  }
}

/**
 * Make sure every requested package is resolvable. Packages already satisfied by
 * PackAPK's own node_modules are not reinstalled.
 */
export async function ensureDependencies(
  requests: DependencyRequest[],
  onProgress?: (msg: string) => void,
): Promise<InstallResult> {
  const warnings: string[] = [];
  const wanted = new Map<string, string>();
  for (const r of requests) {
    if (!PKG_NAME_RE.test(r.name)) {
      warnings.push(`Skipped invalid package name "${r.name}".`);
      continue;
    }
    let range = (r.range || '').trim();
    if (range && !isSafeRange(range)) {
      warnings.push(`"${r.name}@${range}" is not a registry version (git, file, or workspace); using the latest release.`);
      range = 'latest';
    }
    if (PINNED_TO_SERVER.has(r.name) && serverHasPackage(r.name)) continue;
    const serverVer = serverHasPackage(r.name);
    if (serverVer && (!range || satisfies(serverVer, range))) continue;
    wanted.set(r.name, range || 'latest');
  }

  if (wanted.size === 0) {
    return { nodePaths: [SERVER_NODE_MODULES], installed: [], warnings };
  }

  if (!(await checkNpm())) {
    // Without npm, fall back to whatever the server has; resolution errors will name the missing packages.
    const missing = Array.from(wanted.keys()).filter((n) => !serverHasPackage(n));
    if (missing.length) warnings.push(`npm is not available on this server, so these packages could not be installed: ${missing.join(', ')}.`);
    return { nodePaths: [SERVER_NODE_MODULES], installed: [], warnings };
  }

  // Retry with bad entries fixed: unknown versions -> latest, unknown packages -> dropped.
  for (let attempt = 0; ; attempt++) {
    const sorted = Array.from(wanted.entries()).sort(([a], [b]) => a.localeCompare(b));
    try {
      const nodeModules = await installSet(sorted, onProgress);
      return {
        nodePaths: [nodeModules, SERVER_NODE_MODULES],
        installed: sorted.map(([n, r]) => `${n}@${r}`),
        warnings,
      };
    } catch (err) {
      if (!(err instanceof BuildError) || err.code !== 'NPM_INSTALL' || attempt >= 2) throw err;
      const text = err.details.join('\n');
      let changed = false;
      for (const m of text.matchAll(/No matching version found for ((?:@[^/\s]+\/)?[^@\s]+)@(\S+)/g)) {
        if (wanted.has(m[1]) && wanted.get(m[1]) !== 'latest') {
          wanted.set(m[1], 'latest');
          warnings.push(`No version of "${m[1]}" matches ${m[2]}; used the latest release instead.`);
          changed = true;
        }
      }
      for (const m of text.matchAll(/404[^\n]*?registry\.[^/\s]+\/((?:@[^/\s]+(?:%2[fF]|\/))?[^/\s]+)/g)) {
        const name = decodeURIComponent(m[1]).replace(/\s.*$/, '');
        if (wanted.delete(name)) {
          warnings.push(`Package "${name}" does not exist on the npm registry; skipped it.`);
          changed = true;
        }
      }
      if (!changed) throw err;
      if (wanted.size === 0) return { nodePaths: [SERVER_NODE_MODULES], installed: [], warnings };
    }
  }
}

async function installSet(sorted: Array<[string, string]>, onProgress?: (msg: string) => void): Promise<string> {
  const key = crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 24);
  const dir = path.join(cacheRoot(), key);
  const okMarker = path.join(dir, '.packapk-ok');

  if (!fs.existsSync(okMarker)) {
    let job = inflight.get(key);
    if (!job) {
      job = (async () => {
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, 'package.json'),
          JSON.stringify({ name: 'packapk-deps', private: true, version: '0.0.0', dependencies: Object.fromEntries(sorted) }, null, 2),
        );
        onProgress?.(`Installing ${sorted.length} npm package${sorted.length === 1 ? '' : 's'}: ${sorted.map(([n]) => n).slice(0, 6).join(', ')}${sorted.length > 6 ? '…' : ''}`);
        await runner(dir, INSTALL_TIMEOUT_MS);
        fs.writeFileSync(okMarker, new Date().toISOString());
        pruneCache();
      })().finally(() => inflight.delete(key));
      inflight.set(key, job);
    }
    try {
      await job;
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw err;
    }
  } else {
    // Touch so pruning keeps recently used caches
    try {
      const now = new Date();
      fs.utimesSync(dir, now, now);
    } catch {
      // ignore
    }
  }

  return path.join(dir, 'node_modules');
}

/** Parse versions from an `<script type="importmap">` (esm.sh / jsdelivr / unpkg URLs). */
export function versionsFromImportMap(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  const m = html.match(/<script[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!m) return out;
  let map: { imports?: Record<string, string> };
  try {
    map = JSON.parse(m[1]);
  } catch {
    return out;
  }
  for (const [spec, url] of Object.entries(map.imports ?? {})) {
    const name = packageNameOf(spec.replace(/\/$/, ''));
    if (!name || typeof url !== 'string') continue;
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const vm = url.match(new RegExp(`${esc}@([^/?#]+)`));
    out[name] = vm ? decodeURIComponent(vm[1]) : '';
  }
  return out;
}
