/**
 * Build pipeline tests (node:test). Run with `npm test`.
 * npm installs are stubbed so the suite runs offline; set PACKAPK_TEST_NPM=1 to also run a real install.
 */

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  bundleProjectForAndroid,
  extractFilesFromUploads,
  inspectProject,
  sanitizePackageId,
  sanitizeRelativePath,
  type VirtualFile,
} from './bundler.js';
import { BuildError } from './errors.js';
import { buildApkPackage } from './builder.js';
import { satisfies, setNpmRunner, versionsFromImportMap } from './deps.js';
import { extractViteAliases, extractViteDefines, parseConfigObject } from './config.js';
import { tailwindConfigToCss } from './css.js';
import { transformImportMetaGlob } from './plugins.js';

const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'packapk-test-cache-'));
const installs: string[][] = [];

/** Fake npm: writes a tiny CommonJS module for every requested package. */
async function fakeNpm(cwd: string) {
  const pkg = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'));
  const names = Object.keys(pkg.dependencies);
  installs.push(names);
  for (const name of names) {
    const dir = path.join(cwd, 'node_modules', name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '99.0.0', main: 'index.js' }));
    fs.writeFileSync(
      path.join(dir, 'index.js'),
      `function fn(){return ${JSON.stringify(`stub:${name}`)};}\nmodule.exports = fn; module.exports.default = fn; module.exports.create = fn;\n`,
    );
  }
}

before(() => {
  process.env.PACKAPK_NPM_CACHE_DIR = cacheDir;
  setNpmRunner(fakeNpm, true);
});
after(() => {
  setNpmRunner(null);
  fs.rmSync(cacheDir, { recursive: true, force: true });
});

function vf(map: Record<string, string | Buffer>): VirtualFile[] {
  return Object.entries(map).map(([p, c]) => ({ path: p, data: Buffer.isBuffer(c) ? c : Buffer.from(c, 'utf8') }));
}

async function build(map: Record<string, string | Buffer>, label = 'test-app') {
  const files = vf(map);
  const inspection = inspectProject(files, label);
  const result = await bundleProjectForAndroid(files, inspection, 'Test App', '#16a34a');
  const index = result.assets.find((a) => a.zipPath === 'index.html')!.data.toString('utf8');
  return { inspection, result, index, paths: result.assets.map((a) => a.zipPath) };
}

const VITE_INDEX = `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><link rel="icon" type="image/svg+xml" href="/vite.svg" /><title>Vite + React + TS</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`;
const MAIN_TSX = `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);`;

describe('paths and identifiers', () => {
  test('rejects traversal and ignored folders', () => {
    assert.equal(sanitizeRelativePath('../etc/passwd'), null);
    assert.equal(sanitizeRelativePath('C:/Windows/x'), null);
    assert.equal(sanitizeRelativePath('app/node_modules/react/index.js'), null);
    assert.equal(sanitizeRelativePath('src/.git/config'), null);
    assert.equal(sanitizeRelativePath('./src\\App.tsx'), 'src/App.tsx');
  });

  test('package ids avoid Java keywords', () => {
    assert.equal(sanitizePackageId('com.example.new'), 'com.example.newapp');
    assert.equal(sanitizePackageId('x', 'My App'), 'com.packapk.myapp');
  });

  test('semver subset', () => {
    assert.ok(satisfies('19.2.0', '^19.0.0'));
    assert.ok(!satisfies('18.3.1', '^19.0.0'));
    assert.ok(satisfies('0.546.0', '>=0.400.0'));
    assert.ok(!satisfies('0.546.0', '^0.468.0'));
    assert.ok(satisfies('4.1.2', '4.x || 5.x'));
    assert.ok(satisfies('1.2.3', '~1.2.0'));
  });
});

describe('config readers', () => {
  test('vite aliases (object, array, fileURLToPath)', () => {
    assert.deepEqual(extractViteAliases(`export default defineConfig({ resolve: { alias: { '@': path.resolve(__dirname, './src'), '@components': path.resolve(__dirname, 'src', 'components') } } })`), {
      '@': 'src',
      '@components': 'src/components',
    });
    assert.deepEqual(extractViteAliases(`resolve: { alias: [{ find: '~', replacement: fileURLToPath(new URL('./src', import.meta.url)) }] }`), { '~': 'src' });
    assert.deepEqual(extractViteAliases(`resolve: { alias: { '@': path.resolve(__dirname, '.') } }`), { '@': '.' });
  });

  test('vite define with env lookups', () => {
    const d = extractViteDefines(`define: { 'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY), '__APP__': JSON.stringify('x') }`, { GEMINI_API_KEY: 'k1' });
    assert.equal(d['process.env.API_KEY'], '"k1"');
    assert.equal(d.__APP__, '"x"');
  });

  test('tailwind config parsed without executing', () => {
    const cfg = parseConfigObject(`/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ['class'],
  content: ['./src/**/*.{ts,tsx}'],
  theme: { extend: { colors: { brand: { DEFAULT: '#ff0066', light: 'hsl(var(--brand-light))' } }, fontFamily: { display: ['Inter var', 'sans-serif'] } } },
  plugins: [require('tailwindcss-animate')],
}`);
    const css = tailwindConfigToCss(cfg).css;
    assert.match(css, /--color-brand: #ff0066;/);
    assert.match(css, /--color-brand-light: hsl\(var\(--brand-light\)\);/);
    assert.match(css, /--font-display: "Inter var", sans-serif;/);
    assert.match(css, /@custom-variant dark/);
  });

  test('import map versions', () => {
    const v = versionsFromImportMap(`<script type="importmap">{"imports":{"react":"https://esm.sh/react@^19.1.0","react-dom/":"https://esm.sh/react-dom@^19.1.0/","@google/genai":"https://esm.sh/@google/genai@^1.9.0"}}</script>`);
    assert.equal(v.react, '^19.1.0');
    assert.equal(v['react-dom'], '^19.1.0');
    assert.equal(v['@google/genai'], '^1.9.0');
  });

  test('import.meta.glob expands', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-glob-'));
    fs.mkdirSync(path.join(dir, 'src/pages'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src/pages/a.ts'), '');
    fs.writeFileSync(path.join(dir, 'src/pages/b.ts'), '');
    const out = transformImportMetaGlob(`const m = import.meta.glob('./pages/*.ts', { eager: true });`, path.join(dir, 'src/main.ts'), dir);
    assert.match(out, /import \* as __pk_glob_0/);
    assert.match(out, /"\.\/pages\/a\.ts": __pk_glob_0/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('uploads', () => {
  test('nested project root is detected', async () => {
    const zip = new JSZip();
    zip.file('repo/backend/package.json', '{"name":"api","dependencies":{"express":"^4"}}');
    zip.file('repo/frontend/package.json', '{"name":"web","dependencies":{"react":"^19"},"devDependencies":{"vite":"^6"}}');
    zip.file('repo/frontend/index.html', VITE_INDEX);
    zip.file('repo/frontend/src/main.tsx', MAIN_TSX);
    zip.file('repo/frontend/node_modules/react/index.js', 'x');
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    const { files, projectRoot } = await extractFilesFromUploads([{ originalname: 'repo.zip', buffer: buf }]);
    assert.equal(projectRoot, 'frontend');
    assert.ok(files.some((f) => f.path === 'src/main.tsx'));
    assert.ok(!files.some((f) => f.path.includes('node_modules')));
  });

  test('zip bomb is rejected before inflating', async () => {
    const zip = new JSZip();
    zip.file('big.bin', Buffer.alloc(60 * 1024 * 1024));
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    await assert.rejects(
      extractFilesFromUploads([{ originalname: 'bomb.zip', buffer: buf }]),
      (e: unknown) => e instanceof BuildError && e.code === 'LIMIT',
    );
  });
});

describe('builds', () => {
  test('plain static HTML', async () => {
    const { index, inspection } = await build({
      'index.html': '<html><head><title>Hi</title></head><body><h1>Hello</h1><img src="/img/a.png"><script src="app.js"></script></body></html>',
      'app.js': 'console.log(1)',
      'img/a.png': Buffer.from([137, 80, 78, 71]),
    });
    assert.equal(inspection.mode, 'prebuilt');
    assert.match(index, /name="viewport"/);
    assert.match(index, /data-packapk="shim"/);
    assert.match(index, /src="\.\/img\/a\.png"/);
  });

  test('single bare TSX component gets a React root', async () => {
    const { index } = await build({
      'Counter.tsx': `import { useState } from 'react';\nexport default function Counter() { const [n, setN] = useState(0); return <button onClick={() => setN(n + 1)}>{n}</button>; }`,
    });
    assert.match(index, /<div id="root"><\/div>/);
    assert.ok(index.length > 50_000, 'react-dom should be bundled');
  });

  test('Vite React TS template with tsconfig paths, public assets, tailwind v4, and npm deps', async () => {
    installs.length = 0;
    const { index, paths, result } = await build({
      'package.json': JSON.stringify({ name: 'vite-project', dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0', classnames: '^2.1.0', zustand: '^5.0.0' }, devDependencies: { vite: '^6', tailwindcss: '^4', typescript: '^5' } }),
      'index.html': VITE_INDEX,
      'tsconfig.json': `{ "files": [], "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }] }`,
      'tsconfig.app.json': `{ "compilerOptions": { "jsx": "react-jsx", /* comment */ "baseUrl": ".", "paths": { "@ui/*": ["./src/components/*"] }, }, "include": ["src"] }`,
      'tsconfig.node.json': `{ "compilerOptions": {} }`,
      'public/vite.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      'src/main.tsx': MAIN_TSX,
      'src/index.css': '@import "tailwindcss";\n.custom { color: red; }',
      'src/App.tsx': `import classnames from 'classnames';\nimport { create } from 'zustand';\nimport Button from '@ui/Button';\nimport viteLogo from '/vite.svg';\nconst useStore = create();\nexport default function App() { return <div className={classnames('bg-red-500 p-4')} title={String(useStore)}><img src={viteLogo} /><Button /></div>; }`,
      'src/components/Button.tsx': `export default function Button() { return <button className="rounded-xl text-white">Go</button>; }`,
    });
    assert.deepEqual(installs[0]?.sort(), ['classnames', 'zustand']);
    assert.ok(!/type="module"/.test(index), 'module entry removed');
    assert.match(index, /\.bg-red-500/);
    assert.match(index, /\.rounded-xl/);
    assert.match(index, /\.custom/);
    assert.match(index, /stub:classnames/);
    assert.ok(paths.includes('vite.svg'));
    assert.match(index, /href="\.\/vite\.svg"/);
    assert.equal(result.bundleWarnings.filter((w) => /fail/i.test(w)).length, 0);
  });

  test('Tailwind v3 directives + tailwind.config colors', async () => {
    const { index } = await build({
      'package.json': JSON.stringify({ dependencies: { react: '^18', 'react-dom': '^18' }, devDependencies: { tailwindcss: '^3.4.0' } }),
      'index.html': VITE_INDEX,
      'tailwind.config.js': `export default { content: ['./src/**/*.tsx'], theme: { extend: { colors: { brand: '#123456' } } } }`,
      'src/main.tsx': MAIN_TSX,
      'src/index.css': '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n.btn { @apply bg-brand; }',
      'src/App.tsx': `export default function App() { return <p className="text-brand">x</p>; }`,
    });
    assert.match(index, /\.text-brand/);
    assert.match(index, /#123456/);
  });

  test('AI Studio export: import map, Tailwind CDN, process.env define', async () => {
    const { index } = await build({
      'package.json': JSON.stringify({ name: 'ai-app', dependencies: { react: '^19.1.0', 'react-dom': '^19.1.0' }, devDependencies: { vite: '^6' } }),
      'index.html': `<!DOCTYPE html><html><head><title>Mood Board</title><script src="https://cdn.tailwindcss.com"></script><script>tailwind.config = { theme: { extend: { colors: { ink: '#0b0b0b' } } } }</script><script type="importmap">{"imports":{"react":"https://esm.sh/react@^19.1.0","react-dom/":"https://esm.sh/react-dom@^19.1.0/"}}</script></head><body><div id="root"></div><script type="module" src="/index.tsx"></script></body></html>`,
      'vite.config.ts': `import path from 'path';\nimport { defineConfig, loadEnv } from 'vite';\nexport default defineConfig(({ mode }) => { const env = loadEnv(mode, '.', ''); return { define: { 'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY) }, resolve: { alias: { '@': path.resolve(__dirname, '.') } } }; });`,
      '.env.local': 'GEMINI_API_KEY=test-key-123',
      'index.tsx': `import ReactDOM from 'react-dom/client';\nimport App from '@/App';\nReactDOM.createRoot(document.getElementById('root')!).render(<App />);`,
      'App.tsx': `export default function App() { return <div className="bg-ink text-white">{process.env.API_KEY}</div>; }`,
    });
    assert.ok(!index.includes('cdn.tailwindcss.com'));
    assert.ok(!index.includes('importmap'));
    assert.match(index, /\.bg-ink/);
    assert.match(index, /test-key-123/);
  });

  test('vanilla Vite TS with #app, CSS modules, VITE_ env, and .env never shipped', async () => {
    const { index, paths } = await build({
      'package.json': JSON.stringify({ devDependencies: { vite: '^6', typescript: '^5' } }),
      'index.html': `<!doctype html><html><head><title>Vanilla</title></head><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>`,
      '.env': 'VITE_TITLE=Hello from env\nSECRET=nope',
      'src/main.ts': `import styles from './card.module.css';\ndocument.querySelector<HTMLDivElement>('#app')!.innerHTML = '<div class="' + styles.card + '">' + import.meta.env.VITE_TITLE + '</div>';`,
      'src/card.module.css': '.card { padding: 8px; }',
    });
    assert.match(index, /<div id="app"><\/div>/);
    assert.match(index, /Hello from env/);
    assert.ok(!index.includes('nope'));
    assert.ok(!paths.some((p) => p.includes('.env')));
    assert.match(index, /padding:\s*8px/);
  });

  test('top-level await falls back to inline module', async () => {
    const { index, result } = await build({
      'index.html': `<html><body><div id="out"></div><script type="module" src="./main.js"></script></body></html>`,
      'main.js': `const v = await Promise.resolve(42);\ndocument.getElementById('out').textContent = String(v);`,
    });
    assert.match(index, /<script type="module">/);
    assert.ok(result.bundleWarnings.some((w) => /top-level await/.test(w)));
  });

  test('wrong import letter case is fixed', async () => {
    const { result } = await build({
      'index.html': VITE_INDEX,
      'src/main.tsx': `import { createRoot } from 'react-dom/client';\nimport App from './app';\ncreateRoot(document.getElementById('root')!).render(<App />);`,
      'src/App.tsx': `import Button from './components/button';\nexport default function App() { return <Button />; }`,
      'src/components/Button.tsx': `export default function Button() { return <button>x</button>; }`,
    });
    // Case-insensitive file systems (Windows, macOS) resolve these directly; Linux needs the fallback
    if (process.platform === 'linux') assert.ok(result.bundleWarnings.some((w) => /letter case/.test(w)));
    else assert.ok(result.assets.length > 0);
  });

  test('Create React App layout (public/index.html, JSX in .js)', async () => {
    const { index } = await build({
      'package.json': JSON.stringify({ dependencies: { react: '^18', 'react-dom': '^18', 'react-scripts': '5.0.1' } }),
      'public/index.html': `<!DOCTYPE html><html><head><link rel="icon" href="%PUBLIC_URL%/favicon.ico" /><title>React App</title></head><body><div id="root"></div></body></html>`,
      'public/favicon.ico': Buffer.from([0, 0, 1, 0]),
      'src/index.js': `import React from 'react';\nimport ReactDOM from 'react-dom/client';\nimport App from './App';\nReactDOM.createRoot(document.getElementById('root')).render(<App />);`,
      'src/App.js': `export default function App() { return <h1>CRA</h1>; }`,
    });
    assert.match(index, /href="\.\/favicon\.ico"/);
    assert.ok(!index.includes('%PUBLIC_URL%'));
  });

  test('Node built-ins are stubbed instead of failing', async () => {
    const { result } = await build({
      'index.html': VITE_INDEX,
      'src/main.tsx': `import fs from 'fs';\nimport { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')!).render(<p>{typeof fs}</p>);`,
    });
    assert.ok(result.bundleWarnings.some((w) => /"fs"/.test(w)));
  });

  test('pre-built Vite dist: module script (src before type), crossorigin, base path', async () => {
    const { index, paths, inspection } = await build({
      'dist/index.html': `<!doctype html><html><head><script crossorigin src="/my-repo/assets/index-abc.js" type="module"></script><link rel="stylesheet" crossorigin href="/my-repo/assets/index-abc.css"></head><body><div id="root"></div></body></html>`,
      'dist/assets/index-abc.js': `import { msg } from './chunk-1.js';\ndocument.getElementById('root').textContent = msg + new URL('./logo.png', import.meta.url).pathname;`,
      'dist/assets/chunk-1.js': `export const msg = 'from dist';`,
      'dist/assets/index-abc.css': `body { background: url(/my-repo/assets/bg.png); }`,
      'dist/assets/bg.png': Buffer.from([1]),
      'dist/assets/logo.png': Buffer.from([2]),
    });
    assert.equal(inspection.mode, 'prebuilt');
    assert.ok(!/type="module"/.test(index));
    assert.ok(!/crossorigin/.test(index));
    assert.match(index, /from dist/);
    assert.match(index, /href="\.\/assets\/index-abc\.css"/);
    assert.ok(!paths.includes('assets/index-abc.js'), 'inlined module removed');
    const css = (await build({ 'dist/index.html': '<html></html>', 'dist/assets/a.css': 'a{background:url(/assets/bg.png)}', 'dist/assets/bg.png': Buffer.from([1]) })).result.assets.find((a) => a.zipPath === 'assets/a.css')!;
    assert.match(css.data.toString(), /url\(\.\.\/assets\/bg\.png\)/);
  });

  test('missing local import gives a structured error with file and line', async () => {
    await assert.rejects(
      build({
        'index.html': VITE_INDEX,
        'src/main.tsx': `import { createRoot } from 'react-dom/client';\nimport Thing from './does-not-exist';\ncreateRoot(document.getElementById('root')!).render(<Thing />);`,
      }),
      (e: unknown) => {
        assert.ok(e instanceof BuildError);
        assert.equal(e.code, 'MISSING_DEPENDENCY');
        assert.ok(e.details.some((d) => /src\/main\.tsx:2:/.test(d)), e.details.join('\n'));
        return true;
      },
    );
  });

  test('syntax error is reported before installing packages', async () => {
    installs.length = 0;
    await assert.rejects(
      build({
        'package.json': JSON.stringify({ dependencies: { 'left-pad': '^1.3.0' } }),
        'index.html': VITE_INDEX,
        'src/main.tsx': `import pad from 'left-pad';\nconst x = <div>{pad(}</div>;`,
      }),
      (e: unknown) => e instanceof BuildError && e.code === 'SYNTAX',
    );
    assert.equal(installs.length, 0);
  });

  test('end-to-end: signed APK with web assets', async () => {
    const files = vf({ 'index.html': VITE_INDEX, 'src/main.tsx': MAIN_TSX, 'src/index.css': '@import "tailwindcss";', 'src/App.tsx': `export default function App() { return <h1 className="text-3xl">Hi</h1>; }` });
    const inspection = inspectProject(files, 'e2e');
    const stages: string[] = [];
    const r = await buildApkPackage(files, inspection, {
      appName: 'E2E', packageName: 'com.example.e2e', versionName: 'v2.1', versionCode: 3, minSdkVersion: 24, targetSdkVersion: 34,
      orientation: 'portrait', fullscreen: false, usesCleartextTraffic: true, themeColor: '#123456', backgroundColor: '#000000',
      permissions: ['android.permission.INTERNET'], customIconPng: null,
    }, (s) => stages.push(s));
    assert.equal(r.versionName, '2.1');
    assert.ok(r.apkBuffer.length > 10_000);
    const apk = await JSZip.loadAsync(r.apkBuffer);
    assert.ok(apk.file('assets/www/index.html'));
    assert.ok(apk.file('classes.dex'));
    assert.ok(apk.file('AndroidManifest.xml'));
    assert.ok(stages.includes('sign') && stages.includes('bundle'));
  });

  test('source build failure falls back to an included dist/', async () => {
    const { result, index } = await build({
      'package.json': JSON.stringify({ devDependencies: { vite: '^6' } }),
      'index.html': VITE_INDEX,
      'src/main.tsx': `import './nope';`,
      'dist/index.html': '<html><body><p>prebuilt ok</p></body></html>',
    });
    assert.match(index, /prebuilt ok/);
    assert.ok(result.bundleWarnings.length >= 0);
  });
});

if (process.env.PACKAPK_TEST_NPM === '1') {
  describe('real npm (network)', () => {
    test('react-router BrowserRouter, motion, lucide, recharts-style deps install and bundle', async () => {
      setNpmRunner(null);
      process.env.PACKAPK_NPM_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'packapk-real-npm-'));
      const { index, result } = await build({
        'package.json': JSON.stringify({
          dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0', 'react-router-dom': '^7.0.0', 'tiny-invariant': '^1.3.3', 'date-fns': '^4.1.0' },
          devDependencies: { vite: '^6', '@vitejs/plugin-react': '^4', typescript: '^5' },
        }),
        'index.html': VITE_INDEX,
        'src/main.tsx': `import { createRoot } from 'react-dom/client';\nimport { BrowserRouter, Routes, Route } from 'react-router-dom';\nimport invariant from 'tiny-invariant';\nimport { format } from 'date-fns';\ninvariant(true, 'x');\ncreateRoot(document.getElementById('root')!).render(<BrowserRouter><Routes><Route path="/" element={<p>npm works {format(new Date(0), 'yyyy')}</p>} /></Routes></BrowserRouter>);`,
      });
      assert.match(index, /npm works/);
      assert.match(index, /createHashHistory|hashchange/i, 'BrowserRouter replaced with HashRouter');
      assert.ok(!result.bundleWarnings.some((w) => /could not/i.test(w)), result.bundleWarnings.join('\n'));
      setNpmRunner(fakeNpm, true);
    });
  });
}
