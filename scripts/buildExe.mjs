/**
 * Builds a standalone PackAPK executable:
 *   - builds the UI (vite build)
 *   - bundles server.ts with esbuild
 *   - embeds server, UI, and the runtime npm packages in a Node SEA payload
 *   - injects the payload into a copy of node.exe (release/PackAPK.exe)
 *
 * Usage: npm run exe
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeModulesRoot = path.join(projectRoot, 'node_modules');
const buildDir = path.join(projectRoot, 'build');
const releaseDir = path.join(projectRoot, 'release');
const POSTJECT = 'postject@1.0.0-alpha.6';
const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const PAYLOAD_KEY = 'payload.pak';

/** Packages the bundled server and uploaded apps can use at runtime. */
const RUNTIME_PACKAGES = [
  '@google/genai',
  '@tailwindcss/oxide',
  'esbuild',
  'express',
  'jszip',
  'lucide-react',
  'multer',
  'node-forge',
  'pngjs',
  'react',
  'react-dom',
  'scheduler',
  'tailwindcss',
];

function run(command, args, opts = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...opts });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status}`);
}

function runCmd(commandLine, cwd) {
  if (process.platform === 'win32') {
    run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', commandLine], { cwd });
  } else {
    run('sh', ['-c', commandLine], { cwd });
  }
}

function platformMatches(list, current) {
  if (!Array.isArray(list) || list.length === 0) return true;
  const positive = list.filter((x) => !String(x).startsWith('!'));
  const negative = list.filter((x) => String(x).startsWith('!')).map((x) => String(x).slice(1));
  if (negative.includes(current)) return false;
  return positive.length === 0 || positive.includes(current);
}

function resolvePackageDir(name, fromDir) {
  let dir = fromDir;
  while (true) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'));
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    if (path.resolve(dir) === path.resolve(projectRoot)) break;
    const parent = path.dirname(dir);
    if (parent === dir || !parent.startsWith(projectRoot)) break;
    dir = parent;
  }
  return null;
}

function collectRuntimePackages() {
  const queue = [];
  for (const name of RUNTIME_PACKAGES) {
    const dir = resolvePackageDir(name, projectRoot);
    if (!dir) throw new Error(`Runtime package "${name}" is not installed. Run npm install first.`);
    queue.push({ name, dir });
  }

  const selected = new Map();
  while (queue.length) {
    const { name, dir } = queue.shift();
    const rel = path.relative(nodeModulesRoot, dir).replace(/\\/g, '/');
    if (selected.has(rel)) continue;
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!platformMatches(pkg.os, process.platform) || !platformMatches(pkg.cpu, process.arch)) continue;
    if (/-wasm32/i.test(name)) continue;
    selected.set(rel, dir);

    for (const dep of Object.keys(pkg.dependencies || {})) {
      const depDir = resolvePackageDir(dep, dir);
      if (depDir) queue.push({ name: dep, dir: depDir });
    }
    for (const dep of Object.keys(pkg.optionalDependencies || {})) {
      const depDir = resolvePackageDir(dep, dir);
      if (depDir) queue.push({ name: dep, dir: depDir });
    }
  }
  return Array.from(selected.entries())
    .map(([rel, dir]) => ({ rel, dir }))
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

function shouldSkipFile(name) {
  const lower = name.toLowerCase();
  return (
    lower.endsWith('.map') ||
    /\.d\.[cm]?ts$/i.test(lower) ||
    lower === 'readme.md' ||
    lower === 'changelog.md'
  );
}

function addTree(files, dir, prefix) {
  const walk = (current, rel) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' && !rel) continue;
        walk(full, nextRel);
      } else if (entry.isFile()) {
        if (shouldSkipFile(entry.name)) continue;
        files.set(prefix ? `${prefix}/${nextRel}` : nextRel, full);
      }
    }
  };
  walk(dir, '');
}

function addRuntimeNodeModules(files, packages) {
  for (const { rel, dir } of packages) {
    const prefix = `node_modules/${rel}`;
    const walk = (current, sub) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        const nextSub = sub ? `${sub}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(full, nextSub);
        } else if (entry.isFile()) {
          if (shouldSkipFile(entry.name)) continue;
          files.set(`${prefix}/${nextSub}`, full);
        }
      }
    };
    walk(dir, '');
  }
}

function makeArchive(fileEntries) {
  const header = { version: 1, files: [] };
  const chunks = [];
  for (const { p, data, mode } of fileEntries) {
    const compressed = zlib.deflateRawSync(data, { level: 6 });
    const useCompressed = compressed.length < data.length;
    const body = useCompressed ? compressed : data;
    header.files.push({
      p,
      s: data.length,
      c: body.length,
      z: useCompressed ? 1 : 0,
      m: mode,
    });
    chunks.push(body);
  }
  const headerBuffer = Buffer.from(JSON.stringify(header), 'utf8');
  const prefix = Buffer.alloc(12);
  prefix.write('PAPK1', 0, 'ascii');
  prefix.writeUInt32LE(headerBuffer.length, 8);
  return Buffer.concat([prefix, headerBuffer, ...chunks]);
}

async function main() {
  if (process.platform !== 'win32' && process.argv.includes('--win-only')) {
    throw new Error('This build targets Windows x64.');
  }
  console.log('[1/6] Building the UI...');
  run(process.execPath, [path.join(nodeModulesRoot, 'vite', 'bin', 'vite.js'), 'build'], { cwd: projectRoot });

  console.log('[2/6] Bundling the server...');
  fs.rmSync(buildDir, { recursive: true, force: true });
  fs.mkdirSync(buildDir, { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(projectRoot, 'server.ts')],
    outfile: path.join(buildDir, 'server.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: ['node22'],
    packages: 'external',
    sourcemap: false,
    logLevel: 'warning',
  });

  console.log('[3/6] Collecting runtime packages and assets...');
  const files = new Map();
  files.set('server.mjs', path.join(buildDir, 'server.mjs'));
  files.set(
    'package.json',
    (() => {
      const p = path.join(buildDir, 'package.json');
      fs.writeFileSync(p, JSON.stringify({ name: 'packapk', private: true, type: 'module' }, null, 2));
      return p;
    })(),
  );
  addTree(files, path.join(projectRoot, 'dist'), 'dist');
  addRuntimeNodeModules(files, collectRuntimePackages());

  const fileEntries = [];
  for (const [rel, source] of Array.from(files.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    const data = fs.readFileSync(source);
    const stat = fs.statSync(source);
    fileEntries.push({ p: rel, data, mode: stat.mode & 0o777 });
  }
  const archive = makeArchive(fileEntries);
  const version = crypto.createHash('sha256').update(archive).digest('hex').slice(0, 12);
  console.log(`      ${fileEntries.length} files, ${(archive.length / 1024 / 1024).toFixed(1)} MB payload (runtime ${version})`);

  console.log('[4/6] Preparing the SEA payload...');
  const payloadPath = path.join(buildDir, PAYLOAD_KEY);
  fs.writeFileSync(payloadPath, archive);
  const template = fs.readFileSync(path.join(projectRoot, 'scripts', 'seaBootstrap.cjs'), 'utf8');
  const bootstrap = template
    .replaceAll('__PAYLOAD_VERSION__', version)
    .replaceAll('__PAYLOAD_KEY__', PAYLOAD_KEY);
  fs.writeFileSync(path.join(buildDir, 'bootstrap.cjs'), bootstrap);
  fs.writeFileSync(
    path.join(buildDir, 'sea-config.json'),
    JSON.stringify(
      {
        main: 'bootstrap.cjs',
        output: 'sea-prep.blob',
        disableExperimentalSEAWarning: true,
        assets: { [PAYLOAD_KEY]: PAYLOAD_KEY },
      },
      null,
      2,
    ),
  );
  run(process.execPath, ['--experimental-sea-config', 'sea-config.json'], { cwd: buildDir });

  console.log('[5/6] Creating the executable...');
  fs.mkdirSync(releaseDir, { recursive: true });
  const exeName = process.platform === 'win32' ? 'PackAPK.exe' : 'PackAPK';
  const exePath = path.join(releaseDir, exeName);
  const blobName = 'sea-prep.blob';
  fs.rmSync(exePath, { force: true });
  fs.copyFileSync(process.execPath, exePath);
  fs.copyFileSync(path.join(buildDir, blobName), path.join(releaseDir, blobName));
  try {
    runCmd(
      `npx --yes ${POSTJECT} ${exeName} NODE_SEA_BLOB ${blobName} --sentinel-fuse ${SEA_FUSE}`,
      releaseDir,
    );
  } finally {
    fs.rmSync(path.join(releaseDir, blobName), { force: true });
  }

  console.log('[6/6] Cleaning up...');
  fs.rmSync(buildDir, { recursive: true, force: true });

  const sizeMb = (fs.statSync(exePath).size / 1024 / 1024).toFixed(1);
  console.log('');
  console.log(`Done: ${path.relative(projectRoot, exePath)} (${sizeMb} MB)`);
  console.log('Double-click it, or run it from a terminal, to start PackAPK.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
