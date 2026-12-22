/**
 * Safe Web Project Inspector & Bundler.
 *
 * Accepts:
 *  - Zip archives (React/Vite/TS source OR pre-built dist/static site)
 *  - Multi-file / folder uploads
 *  - Single HTML, TSX, JSX, TS, or JS files
 *
 * Security safeguards:
 *  - Blocks Zip Slip / path traversal and absolute paths
 *  - Enforces strict file count & decompressed size limits (zip-bomb guard)
 *  - Never runs untrusted npm scripts or shell commands
 *  - Compiles TS/TSX/JSX/Tailwind v4 inside an isolated temp directory using esbuild
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import * as esbuild from 'esbuild';
import JSZip from 'jszip';
import { compile as compileTailwind } from 'tailwindcss';

const require = createRequire(import.meta.url);

export interface VirtualFile {
  path: string; // normalized POSIX relative path, e.g. src/App.tsx
  data: Buffer;
}

export interface ProjectInspection {
  detectedType: string;
  mode: 'prebuilt' | 'bundle-source' | 'single-html' | 'single-script';
  suggestedAppName: string;
  suggestedPackageId: string;
  suggestedVersion: string;
  entryFile: string;
  fileCount: number;
  totalBytes: number;
  hasTailwind: boolean;
  dependencies: string[];
  warnings: string[];
  filePreview: Array<{ path: string; size: number }>;
}

export interface BundledAsset {
  zipPath: string; // relative to assets/www/
  data: Buffer;
}

const MAX_FILES = 2500;
const MAX_TOTAL_BYTES = 120 * 1024 * 1024; // 120 MB uncompressed limit
const MAX_SINGLE_FILE_BYTES = 40 * 1024 * 1024; // 40 MB single file limit

const IGNORED_PREFIXES = [
  'node_modules/',
  '.git/',
  '.next/cache/',
  '__MACOSX/',
  '.idea/',
  '.vscode/',
];

const IGNORED_FILES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'package-lock.json',
  'bun.lock',
  'bun.lockb',
  'yarn.lock',
  'pnpm-lock.yaml',
]);

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
};

// Injected at top of <head> for ALL bundled apps:
// 1) Safe in-memory Storage shim that ONLY activates when native localStorage/sessionStorage
//    throws SecurityError (e.g. inside a sandboxed preview iframe). On real Android phones,
//    native persistent WebView localStorage is untouched.
// 2) Clean uncaught runtime error reporter so blank screens show an actionable message.
const RUNTIME_SHIM_SCRIPT = `<script>(function(){function makeMem(){var s={};return{get length(){return Object.keys(s).length;},key:function(i){var k=Object.keys(s);return i<k.length?k[i]:null;},getItem:function(k){return Object.prototype.hasOwnProperty.call(s,k)?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},removeItem:function(k){delete s[String(k)];},clear:function(){s={};}};}['localStorage','sessionStorage'].forEach(function(n){try{var t=window[n];var x='__pk_t__';t.setItem(x,'1');t.removeItem(x);}catch(e){try{Object.defineProperty(window,n,{configurable:true,value:makeMem()});}catch(_){}}});function showErr(msg){try{var r=document.getElementById('root');if(r&&r.childElementCount>0)return;var el=document.getElementById('__pk_err__');if(!el){el=document.createElement('div');el.id='__pk_err__';el.style.cssText='position:fixed;inset:0;padding:20px;background:#0f172a;color:#f8fafc;font:13px/1.5 ui-monospace,monospace;overflow:auto;z-index:2147483647;white-space:pre-wrap;';document.body?document.body.appendChild(el):document.documentElement.appendChild(el);}el.textContent='App runtime error:\\n\\n'+msg;}catch(_){}}window.addEventListener('error',function(e){if(e&&e.message){showErr(e.message+(e.filename?'\\n'+e.filename+':'+e.lineno:''));}});window.addEventListener('unhandledrejection',function(e){var r=e&&e.reason;if(r){showErr(r.message||String(r));}});})();</script>`;

export function sanitizeRelativePath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== 'string') return null;
  let normalized = rawPath.replace(/\\/g, '/').trim();
  normalized = normalized.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) return null;
  if (/^[a-zA-Z]:/.test(normalized)) return null;

  const parts = normalized.split('/');
  const safeParts: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') return null;
    safeParts.push(p);
  }
  if (safeParts.length === 0) return null;
  const result = safeParts.join('/');
  if (IGNORED_PREFIXES.some((prefix) => result.startsWith(prefix))) return null;
  if (IGNORED_FILES.has(safeParts[safeParts.length - 1])) return null;
  return result;
}

function stripCommonRootFolder(files: VirtualFile[]): VirtualFile[] {
  if (files.length === 0) return files;
  const firstParts = files.map((f) => f.path.split('/')[0]);
  const root = firstParts[0];
  const allUnderSameRoot =
    files.every((f) => f.path.includes('/')) && firstParts.every((p) => p === root);
  if (!allUnderSameRoot) return files;
  return files.map((f) => ({
    path: f.path.slice(root.length + 1),
    data: f.data,
  }));
}

export async function extractFilesFromUploads(
  uploads: Array<{ originalname: string; buffer: Buffer; relativePath?: string }>,
): Promise<VirtualFile[]> {
  if (uploads.length === 0) {
    throw new Error('No files were uploaded.');
  }

  let files: VirtualFile[] = [];
  let totalBytes = 0;

  const pushSafe = (rawPath: string, data: Buffer) => {
    const clean = sanitizeRelativePath(rawPath);
    if (!clean) return;
    if (files.length >= MAX_FILES) {
      throw new Error(`Project exceeds the ${MAX_FILES}-file safety limit.`);
    }
    if (data.length > MAX_SINGLE_FILE_BYTES) {
      throw new Error(`File "${clean}" exceeds the 40 MB limit.`);
    }
    totalBytes += data.length;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new Error('Project exceeds the 120 MB uncompressed size limit.');
    }
    files.push({ path: clean, data });
  };

  if (uploads.length === 1 && uploads[0].originalname.toLowerCase().endsWith('.zip')) {
    const zip = await JSZip.loadAsync(uploads[0].buffer);
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const clean = sanitizeRelativePath(entry.name);
      if (!clean) continue;
      pushSafe(clean, await entry.async('nodebuffer'));
    }
  } else {
    for (const u of uploads) {
      if (u.originalname.toLowerCase().endsWith('.zip')) {
        const zip = await JSZip.loadAsync(u.buffer);
        for (const entry of Object.values(zip.files)) {
          if (entry.dir) continue;
          const clean = sanitizeRelativePath(entry.name);
          if (!clean) continue;
          pushSafe(clean, await entry.async('nodebuffer'));
        }
      } else {
        pushSafe(u.relativePath || u.originalname, u.buffer);
      }
    }
  }

  if (files.length === 0) {
    throw new Error('No usable project files were found in the upload.');
  }

  files = stripCommonRootFolder(files);
  return files;
}

export function slugifyAppName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .replace(/^[0-9]+/, '');
  return (slug || 'myapp').slice(0, 32);
}

export function sanitizePackageId(pkgId: string, fallbackName = 'myapp'): string {
  const cleaned = (pkgId || '')
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, '')
    .split('.')
    .filter(Boolean)
    .map((seg) => seg.replace(/^[0-9_]+/, '') || 'app');

  if (cleaned.length < 2) {
    return `com.packapk.${slugifyAppName(fallbackName)}`;
  }
  return cleaned.join('.').slice(0, 80);
}

function titleFromFilename(name: string): string {
  return (
    name
      .replace(/\.[^.]+$/, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || 'My App'
  );
}

function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!match) return null;
  const text = match[1].trim();
  if (!text || /my google ai studio app|vite \+ react|react app|document/i.test(text)) {
    return null;
  }
  return text.slice(0, 48);
}

export function inspectProject(files: VirtualFile[], uploadLabel?: string): ProjectInspection {
  const byPath = new Map<string, VirtualFile>(files.map((f) => [f.path, f]));
  const totalBytes = files.reduce((acc, f) => acc + f.data.length, 0);
  const warnings: string[] = [];

  let pkgJson: {
    name?: string;
    version?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  } | null = null;

  const pkgFile = byPath.get('package.json');
  if (pkgFile) {
    try {
      pkgJson = JSON.parse(pkgFile.data.toString('utf8'));
    } catch {
      warnings.push('package.json could not be parsed; using defaults.');
    }
  }

  const allDeps = {
    ...(pkgJson?.dependencies ?? {}),
    ...(pkgJson?.devDependencies ?? {}),
  };
  const depNames = Object.keys(allDeps);

  const hasDistIndex =
    byPath.has('dist/index.html') ||
    byPath.has('build/index.html') ||
    byPath.has('out/index.html');

  const sourceCandidates = [
    'src/main.tsx',
    'src/index.tsx',
    'src/main.ts',
    'src/index.ts',
    'src/main.jsx',
    'src/index.jsx',
    'src/main.js',
    'src/App.tsx',
    'src/App.jsx',
    'main.tsx',
    'index.tsx',
    'App.tsx',
    'main.jsx',
    'App.jsx',
  ];
  const sourceEntry = sourceCandidates.find((c) => byPath.has(c)) ?? null;
  const rootHtml = byPath.get('index.html') ?? null;

  // Detect script src directly referenced inside root index.html (e.g. /src/main.tsx or /index.tsx)
  let htmlScriptEntry: string | null = null;
  let rootHtmlPointsToSource = false;
  if (rootHtml) {
    const htmlStr = rootHtml.data.toString('utf8');
    const srcMatch = htmlStr.match(
      /<script[^>]+src=["']([^"']*\.(tsx?|jsx))["']/i,
    );
    if (srcMatch) {
      rootHtmlPointsToSource = true;
      const cleaned = sanitizeRelativePath(srcMatch[1]);
      if (cleaned && byPath.has(cleaned)) {
        htmlScriptEntry = cleaned;
      }
    }
  }

  let mode: ProjectInspection['mode'] = 'prebuilt';
  let entryFile = 'index.html';
  let detectedType = 'Static Web App';

  const hasReact = depNames.includes('react') || files.some((f) => /\.(tsx|jsx)$/.test(f.path));
  const hasVite = depNames.includes('vite') || files.some((f) => /^vite\.config\./.test(f.path));
  const hasTs = depNames.includes('typescript') || files.some((f) => /\.tsx?$/.test(f.path));
  const hasTailwind =
    depNames.includes('tailwindcss') ||
    files.some((f) => {
      if (!f.path.endsWith('.css')) return false;
      const txt = f.data.toString('utf8');
      return (
        txt.includes('@import "tailwindcss"') ||
        txt.includes("@import 'tailwindcss'") ||
        txt.includes('@tailwind')
      );
    });

  if (files.length === 1 && /\.(tsx|jsx|ts|js)$/i.test(files[0].path)) {
    mode = 'single-script';
    entryFile = files[0].path;
    detectedType = /\.tsx$/i.test(entryFile)
      ? 'Single React TypeScript Component'
      : /\.jsx$/i.test(entryFile)
      ? 'Single React Component'
      : 'Single Script File';
  } else if (files.length === 1 && /\.html?$/i.test(files[0].path)) {
    mode = 'single-html';
    entryFile = files[0].path;
    detectedType = 'Single HTML File';
  } else if (hasDistIndex) {
    mode = 'prebuilt';
    entryFile = byPath.has('dist/index.html')
      ? 'dist/index.html'
      : byPath.has('build/index.html')
      ? 'build/index.html'
      : 'out/index.html';
    detectedType = hasReact
      ? `Pre-built ${hasVite ? 'Vite + ' : ''}React App`
      : 'Pre-built Web App';
  } else if (htmlScriptEntry || (sourceEntry && (rootHtmlPointsToSource || !rootHtml || hasReact || hasTs))) {
    mode = 'bundle-source';
    entryFile = htmlScriptEntry || sourceEntry!;
    const parts: string[] = [];
    if (hasVite) parts.push('Vite');
    if (hasReact) parts.push('React');
    if (hasTs) parts.push('TypeScript');
    if (hasTailwind) parts.push('Tailwind');
    detectedType = parts.length > 0 ? parts.join(' + ') : 'JavaScript Source Project';
  } else if (rootHtml) {
    mode = 'prebuilt';
    entryFile = 'index.html';
    detectedType = hasReact ? 'HTML / React Web App' : 'HTML / CSS / JS Web App';
  } else {
    const anyHtml = files.find((f) => /\.html?$/i.test(f.path));
    const anyScript = files.find((f) => /\.(tsx|jsx|ts|js)$/i.test(f.path));
    if (anyHtml) {
      mode = 'prebuilt';
      entryFile = anyHtml.path;
      detectedType = 'Static HTML App';
    } else if (anyScript) {
      mode = 'single-script';
      entryFile = anyScript.path;
      detectedType = 'Source Script';
      warnings.push(`No index.html found; wrapping ${anyScript.path} in a mobile shell.`);
    } else {
      throw new Error('Could not find an index.html or JS/TS entry file in the uploaded project.');
    }
  }

  const htmlForTitle =
    (entryFile.endsWith('.html') ? byPath.get(entryFile) : null) ?? rootHtml;
  const htmlTitle = htmlForTitle ? extractHtmlTitle(htmlForTitle.data.toString('utf8')) : null;
  const pkgName =
    pkgJson?.name && pkgJson.name !== 'react-example' ? titleFromFilename(pkgJson.name) : null;
  const fallbackName = uploadLabel ? titleFromFilename(uploadLabel) : 'My Web App';
  const suggestedAppName = (htmlTitle || pkgName || fallbackName).slice(0, 40);
  const suggestedPackageId = `com.packapk.${slugifyAppName(suggestedAppName)}`;
  const suggestedVersion =
    pkgJson?.version && /^\d+\.\d+/.test(pkgJson.version) && pkgJson.version !== '0.0.0'
      ? pkgJson.version
      : '1.0.0';

  const filePreview = [...files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .slice(0, 60)
    .map((f) => ({ path: f.path, size: f.data.length }));

  return {
    detectedType,
    mode,
    suggestedAppName,
    suggestedPackageId,
    suggestedVersion,
    entryFile,
    fileCount: files.length,
    totalBytes,
    hasTailwind,
    dependencies: depNames.slice(0, 20),
    warnings,
    filePreview,
  };
}

function escapeHtmlAttr(str: string): string {
  return str.replace(/[<>&"]/g, (ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : '&quot;',
  );
}

function injectIntoHead(html: string, snippet: string): string {
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n  ${snippet}`);
  }
  return `<!doctype html><html><head>\n  ${snippet}\n</head><body>${html}</body></html>`;
}

function ensureMobileViewportAndTitle(html: string, appName: string, themeColor: string): string {
  let out = html;
  const safeTitle = escapeHtmlAttr(appName);

  // Rewrite root-relative local asset URLs (e.g. src="/assets/foo.js" -> src="./assets/foo.js")
  out = out.replace(
    /\b(src|href)=(["'])\/(?!\/|android_asset|data:|blob:|http:|https:)([^"']+)\2/gi,
    (_m, attr, quote, rest) => `${attr}=${quote}./${rest}${quote}`,
  );

  // Ensure viewport meta exists
  if (!/<meta[^>]+name=["']viewport["']/i.test(out)) {
    out = injectIntoHead(
      out,
      `<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />`,
    );
  }

  // Ensure theme-color meta
  if (!/<meta[^>]+name=["']theme-color["']/i.test(out)) {
    out = injectIntoHead(out, `<meta name="theme-color" content="${themeColor}" />`);
  }

  // Inject safe storage shim + runtime error overlay BEFORE user scripts run
  if (!out.includes('__pk_err__')) {
    out = injectIntoHead(out, RUNTIME_SHIM_SCRIPT);
  }

  // Ensure title reflects chosen appName
  if (/<title[^>]*>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`);
  } else {
    out = injectIntoHead(out, `<title>${safeTitle}</title>`);
  }

  return out;
}

function collectCssCandidates(workDir: string): string[] {
  const candidates = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '__packapk_out__') {
        continue;
      }
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(tsx|jsx|ts|js|mjs|html|htm|svg)$/i.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        // Match class tokens inside strings, template literals, and className expressions
        const quoted = text.match(/(["'`])(?:\\.|(?!\1)[\s\S]){1,600}?\1/g) ?? [];
        for (const chunk of quoted) {
          const inner = chunk.slice(1, -1);
          for (const rawTok of inner.split(/[\s,]+/)) {
            const tok = rawTok.trim();
            if (
              tok.length >= 1 &&
              tok.length <= 96 &&
              !tok.includes('<') &&
              !tok.includes('>') &&
              !tok.includes(';') &&
              /^[!@a-zA-Z0-9\-:/\[\]#().%_+*]+$/.test(tok)
            ) {
              candidates.add(tok);
            }
          }
        }
      }
    }
  };
  walk(workDir);
  return Array.from(candidates);
}

function getTailwindPkgDir(): string | null {
  try {
    return path.dirname(require.resolve('tailwindcss/package.json'));
  } catch {
    return null;
  }
}

async function tryCompileTailwindCss(
  cssText: string,
  workDir: string,
  bundleWarnings: string[],
): Promise<string> {
  const usesTailwind =
    cssText.includes('@import "tailwindcss"') ||
    cssText.includes("@import 'tailwindcss'") ||
    cssText.includes('@tailwind') ||
    cssText.includes('@theme') ||
    cssText.includes('@apply');

  if (!usesTailwind) return cssText;

  const twPkgDir = getTailwindPkgDir();
  if (!twPkgDir) {
    bundleWarnings.push('Tailwind stylesheet engine unavailable; raw CSS kept.');
    return cssText
      .replace(/@import\s+["']tailwindcss["'];?/g, '')
      .replace(/@custom-variant[^;]+;/g, '');
  }

  try {
    // Convert Tailwind v3 directives to v4 entry seamlessly
    let input = cssText;
    if (/@tailwind\s+(base|components|utilities);/.test(input)) {
      input = input.replace(/@tailwind\s+(base|components|utilities);/g, '');
      if (!/tailwindcss/.test(input)) {
        input = `@import "tailwindcss";\n${input}`;
      }
    }

    const compiler = await compileTailwind(input, {
      base: workDir,
      loadStylesheet: async (id: string, base: string) => {
        if (id === 'tailwindcss' || id === 'tailwindcss/index.css') {
          const p = path.join(twPkgDir, 'index.css');
          return { base: twPkgDir, path: p, content: fs.readFileSync(p, 'utf8') };
        }
        if (id.startsWith('tailwindcss/')) {
          const rel = id.slice('tailwindcss/'.length);
          const p = path.resolve(twPkgDir, rel);
          if (p.startsWith(twPkgDir + path.sep) && fs.existsSync(p)) {
            return { base: path.dirname(p), path: p, content: fs.readFileSync(p, 'utf8') };
          }
        }
        const resolved = path.resolve(base, id);
        if (resolved.startsWith(workDir + path.sep) && fs.existsSync(resolved)) {
          return {
            base: path.dirname(resolved),
            path: resolved,
            content: fs.readFileSync(resolved, 'utf8'),
          };
        }
        return { base, path: resolved, content: '' };
      },
    });

    const candidates = collectCssCandidates(workDir);
    return compiler.build(candidates);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    bundleWarnings.push(`Tailwind CSS partial fallback: ${msg.slice(0, 120)}`);
    return cssText
      .replace(/@import\s+["']tailwindcss["'];?/g, '')
      .replace(/@custom-variant[^;]+;/g, '');
  }
}

function extractHeadExtras(html: string): string {
  const parts: string[] = [];
  // Preserve Google Fonts / external font links & inline <style> blocks
  const styleMatches = html.match(/<style[^>]*>[\s\S]*?<\/style>/gi) ?? [];
  for (const s of styleMatches) parts.push(s);

  const linkMatches = html.match(/<link[^>]+>/gi) ?? [];
  for (const l of linkMatches) {
    // Skip local stylesheet links (already compiled from CSS files) & modulepreloads
    if (/rel=["']modulepreload["']/i.test(l)) continue;
    if (/rel=["']stylesheet["']/i.test(l) && !/href=["']https?:\/\//i.test(l)) continue;
    if (/href=["']https?:\/\/fonts\.(googleapis|gstatic)\.com/i.test(l)) {
      parts.push(l);
    }
  }
  return parts.join('\n  ');
}

function extractBodyClass(html: string): string {
  const m = html.match(/<body[^>]*\bclass=["']([^"']+)["']/i);
  return m ? m[1] : '';
}

function extractHtmlClass(html: string): string {
  const m = html.match(/<html[^>]*\bclass=["']([^"']+)["']/i);
  return m ? m[1] : '';
}

function rewriteRootAssetRefsInJs(js: string, existingPaths: Set<string>): string {
  // Rewrite "/src/assets/..." or "/images/..." strings to "./..." only when the file exists in assets/www/
  return js.replace(
    /(["'`])\/((?:src\/assets|assets|images|img|icons|sprites|audio|sounds|media|fonts)\/[^"'`\\]+)\1/g,
    (full, quote, rel) => {
      if (existingPaths.has(rel)) {
        return `${quote}./${rel}${quote}`;
      }
      return full;
    },
  );
}

function buildAtAliasPlugin(workDir: string): esbuild.Plugin {
  const srcDir = path.join(workDir, 'src');
  const tryExtensions = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];

  return {
    name: 'packapk-at-alias',
    setup(build) {
      build.onResolve({ filter: /^@\// }, (args) => {
        const sub = args.path.slice(2);
        for (const base of [workDir, srcDir]) {
          for (const ext of tryExtensions) {
            const candidate = path.resolve(base, sub + ext);
            if (
              candidate.startsWith(workDir + path.sep) &&
              fs.existsSync(candidate) &&
              fs.statSync(candidate).isFile()
            ) {
              return { path: candidate };
            }
          }
        }
        return null;
      });
    },
  };
}

function inlineAssetsForPreview(html: string, assets: BundledAsset[]): string {
  const assetMap = new Map(assets.map((a) => [a.zipPath.replace(/^\.\//, ''), a.data]));
  let out = html;

  out = out.replace(
    /<link[^>]+rel=["']stylesheet["'][^>]+href=["']\.\/([^"'?#]+)["'][^>]*>/gi,
    (full, href) => {
      const cssBuf = assetMap.get(href);
      if (!cssBuf) return full;
      return `<style>\n${cssBuf.toString('utf8')}\n</style>`;
    },
  );

  out = out.replace(
    /<script[^>]+src=["']\.\/([^"'?#]+)["'][^>]*><\/script>/gi,
    (full, src) => {
      const jsBuf = assetMap.get(src);
      if (!jsBuf || jsBuf.length > 5 * 1024 * 1024) return full;
      const safeJs = jsBuf.toString('utf8').replace(/<\/script/gi, '<\\/script');
      const isMod = /\btype=["']module["']/i.test(full);
      return `<script${isMod ? ' type="module"' : ''}>\n${safeJs}\n</script>`;
    },
  );

  // Inline local small image data URLs inside preview srcDoc so srcDoc renders images cleanly!
  out = out.replace(
    /\bsrc=["']\.\/([^"'?#]+)["']/gi,
    (full, rel) => {
      const buf = assetMap.get(rel);
      if (!buf || buf.length > 2 * 1024 * 1024) return full;
      const mime = getMimeType(rel).split(';')[0];
      if (!mime.startsWith('image/')) return full;
      return `src="data:${mime};base64,${buf.toString('base64')}"`;
    },
  );

  return out;
}

export async function bundleProjectForAndroid(
  files: VirtualFile[],
  inspection: ProjectInspection,
  appName: string,
  themeColor: string,
): Promise<{
  assets: BundledAsset[];
  previewHtml: string;
  bundleWarnings: string[];
}> {
  const bundleWarnings: string[] = [...inspection.warnings];

  // 1. Pre-built static or single HTML mode
  if (inspection.mode === 'prebuilt' || inspection.mode === 'single-html') {
    const entryDir = path.posix.dirname(inspection.entryFile);
    const rootPrefix = entryDir === '.' ? '' : `${entryDir}/`;
    const assets: BundledAsset[] = [];

    let entryHtml = '';
    for (const f of files) {
      if (rootPrefix && !f.path.startsWith(rootPrefix)) continue;
      const rel = rootPrefix ? f.path.slice(rootPrefix.length) : f.path;
      if (!rel) continue;

      if (f.path === inspection.entryFile) {
        entryHtml = ensureMobileViewportAndTitle(f.data.toString('utf8'), appName, themeColor);
        assets.push({ zipPath: 'index.html', data: Buffer.from(entryHtml, 'utf8') });
      } else {
        assets.push({ zipPath: rel, data: f.data });
      }
    }

    // Attempt to re-bundle Vite module entry scripts into classic IIFE for file:// Android WebView
    if (/<script[^>]+type=["']module["'][^>]+src=/i.test(entryHtml)) {
      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'packapk-mod-'));
      try {
        for (const a of assets) {
          const dest = path.resolve(workDir, a.zipPath);
          if (!dest.startsWith(workDir + path.sep)) continue;
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, a.data);
        }
        const modMatch = entryHtml.match(
          /<script[^>]+type=["']module["'][^>]+src=["']\.\/([^"'?#]+)["'][^>]*><\/script>/i,
        );
        if (modMatch) {
          const modPath = path.resolve(workDir, modMatch[1]);
          if (modPath.startsWith(workDir + path.sep) && fs.existsSync(modPath)) {
            const bundled = await esbuild.build({
              entryPoints: [modPath],
              bundle: true,
              format: 'iife',
              platform: 'browser',
              target: ['es2019'],
              minify: true,
              write: false,
              logLevel: 'silent',
            });
            const outJs = bundled.outputFiles[0]?.text;
            if (outJs) {
              const safeJs = outJs.replace(/<\/script/gi, '<\\/script');
              const patchedIndex = inlineAssetsForPreview(entryHtml, assets).replace(
                /<script[^>]+type=["']module["'][^>]*>[\s\S]*?<\/script>/i,
                `<script>\n${safeJs}\n</script>`,
              );
              const idxAsset = assets.find((a) => a.zipPath === 'index.html');
              if (idxAsset) idxAsset.data = Buffer.from(patchedIndex, 'utf8');
              entryHtml = patchedIndex;
            }
          }
        }
      } catch {
        bundleWarnings.push(
          'Compiled module script kept as-is; enable local asset access on Android WebView.',
        );
      } finally {
        fs.rmSync(workDir, { recursive: true, force: true });
      }
    }

    const previewHtml = inlineAssetsForPreview(entryHtml, assets);
    // Keep APK index.html with inlined local CSS/JS when possible so it boots fast offline
    const idxAsset = assets.find((a) => a.zipPath === 'index.html');
    if (idxAsset && previewHtml.length < 6 * 1024 * 1024) {
      idxAsset.data = Buffer.from(previewHtml, 'utf8');
    }

    return { assets, previewHtml, bundleWarnings };
  }

  // 2. Source project (React / Vite / TypeScript / Tailwind / JSX / JS)
  const tmpId = crypto.randomBytes(8).toString('hex');
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `packapk-${tmpId}-`));
  const serverNodeModules = path.resolve(process.cwd(), 'node_modules');

  try {
    for (const f of files) {
      const dest = path.resolve(workDir, f.path);
      if (!dest.startsWith(workDir + path.sep)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, f.data);
    }

    let entryPath = path.resolve(workDir, inspection.entryFile);
    if (!entryPath.startsWith(workDir + path.sep) || !fs.existsSync(entryPath)) {
      throw new Error(`Entry file "${inspection.entryFile}" could not be located.`);
    }

    const entryText = fs.readFileSync(entryPath, 'utf8');
    const looksLikeBareComponent =
      (inspection.mode === 'single-script' || /App\.(tsx|jsx)$/i.test(inspection.entryFile)) &&
      !/createRoot|ReactDOM\.render|document\.getElementById/.test(entryText) &&
      /export\s+default\s+/.test(entryText);

    if (looksLikeBareComponent) {
      const wrapperPath = path.join(workDir, '__packapk_entry__.tsx');
      const importRel =
        './' +
        path
          .relative(workDir, entryPath)
          .replace(/\\/g, '/')
          .replace(/\.(tsx?|jsx?)$/, '');
      fs.writeFileSync(
        wrapperPath,
        `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from ${JSON.stringify(importRel)};

const el = document.getElementById('root') || (() => {
  const d = document.createElement('div');
  d.id = 'root';
  document.body.appendChild(d);
  return d;
})();
createRoot(el).render(<App />);
`,
        'utf8',
      );
      entryPath = wrapperPath;
    }

    // Gather & compile CSS files (including full Tailwind v4 resolution!)
    const compiledCssChunks: string[] = [];
    const cssFiles = files
      .filter((f) => f.path.endsWith('.css'))
      .sort((a, b) => a.path.localeCompare(b.path));

    let sawTailwind = false;
    for (const f of cssFiles) {
      const cssStr = f.data.toString('utf8');
      if (cssStr.includes('tailwindcss') || cssStr.includes('@tailwind')) {
        sawTailwind = true;
      }
      const outCss = await tryCompileTailwindCss(cssStr, workDir, bundleWarnings);
      if (outCss.trim()) compiledCssChunks.push(outCss);
    }

    // If the project has Tailwind classes in TSX/JSX/HTML but no CSS file importing tailwindcss, compile Tailwind automatically
    if (!sawTailwind && inspection.hasTailwind) {
      const outCss = await tryCompileTailwindCss('@import "tailwindcss";', workDir, bundleWarnings);
      if (outCss.trim()) compiledCssChunks.unshift(outCss);
    }

    const cssStripPlugin: esbuild.Plugin = {
      name: 'packapk-css-handler',
      setup(build) {
        build.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'css' }));
      },
    };

    const outDir = path.join(workDir, '__packapk_out__');
    fs.mkdirSync(outDir, { recursive: true });

    await esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: ['es2019'],
      minify: true,
      outfile: path.join(outDir, 'app.js'),
      jsx: 'automatic',
      nodePaths: [serverNodeModules],
      plugins: [cssStripPlugin, buildAtAliasPlugin(workDir)],
      define: {
        'process.env.NODE_ENV': '"production"',
        'import.meta.env': JSON.stringify({
          MODE: 'production',
          BASE_URL: './',
          PROD: true,
          DEV: false,
          SSR: false,
        }),
        'import.meta.env.MODE': '"production"',
        'import.meta.env.BASE_URL': '"./"',
        'import.meta.env.PROD': 'true',
        'import.meta.env.DEV': 'false',
        'import.meta.env.SSR': 'false',
      },
      loader: {
        '.svg': 'dataurl',
        '.png': 'dataurl',
        '.jpg': 'dataurl',
        '.jpeg': 'dataurl',
        '.webp': 'dataurl',
        '.gif': 'dataurl',
        '.woff2': 'dataurl',
        '.woff': 'dataurl',
        '.ttf': 'dataurl',
        '.mp3': 'dataurl',
        '.wav': 'dataurl',
      },
      logLevel: 'silent',
    });

    // Collect static public/ and src/assets/ files for APK assets/www/
    const extraAssets: BundledAsset[] = [];
    const existingAssetPaths = new Set<string>();
    for (const f of files) {
      if (f.path.startsWith('public/')) {
        const rel = f.path.slice('public/'.length);
        if (rel) {
          extraAssets.push({ zipPath: rel, data: f.data });
          existingAssetPaths.add(rel);
        }
      } else if (f.path.startsWith('src/assets/')) {
        extraAssets.push({ zipPath: f.path, data: f.data });
        existingAssetPaths.add(f.path);
      }
    }

    let jsCode = fs.readFileSync(path.join(outDir, 'app.js'), 'utf8');
    jsCode = rewriteRootAssetRefsInJs(jsCode, existingAssetPaths);
    const safeJs = jsCode.replace(/<\/script/gi, '<\\/script');
    const cssCode = compiledCssChunks.join('\n').replace(/<\/style/gi, '<\\/style');

    const rootHtmlFile = files.find((f) => f.path === 'index.html');
    const rootHtmlStr = rootHtmlFile ? rootHtmlFile.data.toString('utf8') : '';
    const headExtras = rootHtmlStr ? extractHeadExtras(rootHtmlStr) : '';
    const bodyClass = rootHtmlStr ? extractBodyClass(rootHtmlStr) : '';
    const htmlClass = rootHtmlStr ? extractHtmlClass(rootHtmlStr) : '';

    const finalHtml = `<!doctype html>
<html lang="en"${htmlClass ? ` class="${escapeHtmlAttr(htmlClass)}"` : ''}>
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <meta name="theme-color" content="${themeColor}" />
  <title>${escapeHtmlAttr(appName)}</title>
  ${RUNTIME_SHIM_SCRIPT}
  ${headExtras}
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; min-height: 100%; }
    html, body { font-family: system-ui, -apple-system, sans-serif; -webkit-tap-highlight-color: transparent; }
    ${cssCode}
  </style>
</head>
<body${bodyClass ? ` class="${escapeHtmlAttr(bodyClass)}"` : ''}>
  <div id="root"></div>
  <script>
${safeJs}
  </script>
</body>
</html>`;

    const assets: BundledAsset[] = [
      { zipPath: 'index.html', data: Buffer.from(finalHtml, 'utf8') },
      ...extraAssets,
    ];

    const previewHtml = inlineAssetsForPreview(finalHtml, assets);

    return { assets, previewHtml, bundleWarnings };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Bundling failed: ${msg.slice(0, 400)}`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? 'application/octet-stream';
}
