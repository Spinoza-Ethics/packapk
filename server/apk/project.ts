/**
 * Upload extraction, project-root discovery, and project inspection.
 *
 * Security safeguards:
 *  - Blocks Zip Slip / path traversal and absolute paths
 *  - Checks declared uncompressed sizes before inflating zip entries (zip-bomb guard)
 *  - Enforces file count and size limits
 */

import path from 'node:path';
import JSZip from 'jszip';
import { BuildError } from './errors.js';

export interface VirtualFile {
  path: string; // normalized POSIX relative path, e.g. src/App.tsx
  data: Buffer;
  mtime?: number; // ms since epoch, when known
}

export type ProjectMode = 'prebuilt' | 'bundle-source' | 'single-html' | 'single-script';

export interface ProjectInspection {
  detectedType: string;
  mode: ProjectMode;
  suggestedAppName: string;
  suggestedPackageId: string;
  suggestedVersion: string;
  entryFile: string;
  /** HTML template used for source builds ('' when none, a shell is generated). */
  htmlFile: string;
  /** Pre-built folder (dist/, build/, ...) usable as a fallback ('' when none). */
  prebuiltDir: string;
  /** Source entry usable as a fallback when mode is prebuilt ('' when none). */
  sourceEntry: string;
  /** Folder inside the upload that was treated as the project root ('' = top level). */
  projectRoot: string;
  fileCount: number;
  totalBytes: number;
  hasTailwind: boolean;
  dependencies: string[];
  warnings: string[];
  filePreview: Array<{ path: string; size: number }>;
}

export const LIMITS = {
  maxFiles: 5000,
  maxTotalBytes: 150 * 1024 * 1024,
  maxSingleFileBytes: 50 * 1024 * 1024,
};

/** Path segments that are never part of a deployable web app. */
const IGNORED_SEGMENTS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  '__MACOSX',
  '.idea',
  '.vscode',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.parcel-cache',
  '.vercel',
  '.netlify',
  '.vite',
  '.yarn',
  '.pnpm-store',
  'coverage',
  '__pycache__',
]);

const IGNORED_FILES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  'package-lock.json',
  'npm-shrinkwrap.json',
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
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.webmanifest': 'application/manifest+json',
};

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? 'application/octet-stream';
}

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
    if (IGNORED_SEGMENTS.has(p)) return null;
    safeParts.push(p);
  }
  if (safeParts.length === 0) return null;
  if (IGNORED_FILES.has(safeParts[safeParts.length - 1])) return null;
  return safeParts.join('/');
}

function stripCommonRootFolder(files: VirtualFile[]): VirtualFile[] {
  let current = files;
  // Repeat: zips sometimes contain project/project/...
  for (let guard = 0; guard < 4; guard++) {
    if (current.length === 0) return current;
    const root = current[0].path.split('/')[0];
    const allUnder = current.every((f) => f.path.includes('/') && f.path.split('/')[0] === root);
    if (!allUnder) return current;
    current = current.map((f) => ({ ...f, path: f.path.slice(root.length + 1) }));
  }
  return current;
}

function depthOf(dir: string): number {
  return dir === '' ? 0 : dir.split('/').length;
}

interface RootCandidate {
  dir: string;
  hasPkg: boolean;
  hasHtml: boolean;
  hasVite: boolean;
  hasWebDeps: boolean;
}

/**
 * Pick the folder that is the actual web app inside a bigger upload
 * (e.g. `frontend/`, `client/`, `apps/web/`) and keep only its files.
 */
export function selectProjectRoot(files: VirtualFile[]): { files: VirtualFile[]; root: string } {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const dirs = new Map<string, RootCandidate>();
  const ensure = (dir: string) => {
    let c = dirs.get(dir);
    if (!c) {
      c = { dir, hasPkg: false, hasHtml: false, hasVite: false, hasWebDeps: false };
      dirs.set(dir, c);
    }
    return c;
  };

  for (const f of files) {
    const dir = path.posix.dirname(f.path) === '.' ? '' : path.posix.dirname(f.path);
    const base = path.posix.basename(f.path);
    // Don't treat build output folders or public/ as a project root
    if (/(^|\/)(dist|build|out|public)$/.test(dir)) continue;
    if (base === 'package.json') {
      const c = ensure(dir);
      c.hasPkg = true;
      try {
        const pkg = JSON.parse(f.data.toString('utf8'));
        const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        c.hasWebDeps = ['react', 'vite', 'react-dom', 'preact', 'react-scripts', 'solid-js', 'lit'].some(
          (d) => d in deps,
        );
        if ('vite' in deps) c.hasVite = true;
      } catch {
        // ignore
      }
    } else if (base === 'index.html') {
      ensure(dir).hasHtml = true;
    } else if (/^vite\.config\.(ts|js|mjs|mts|cjs)$/.test(base)) {
      ensure(dir).hasVite = true;
    }
  }

  if (dirs.size === 0) return { files, root: '' };

  const all = Array.from(dirs.values());
  const score = (c: RootCandidate) =>
    (c.hasHtml ? 4 : 0) + (c.hasVite ? 3 : 0) + (c.hasWebDeps ? 3 : 0) + (c.hasPkg ? 1 : 0);
  all.sort((a, b) => score(b) - score(a) || depthOf(a.dir) - depthOf(b.dir) || a.dir.localeCompare(b.dir));
  const best = all[0];

  // Top level wins if it is a project at all and best is not clearly better
  const top = dirs.get('');
  if (top && (top.hasPkg || top.hasHtml) && score(top) >= score(best)) return { files, root: '' };
  if (!best || best.dir === '') return { files, root: '' };

  const prefix = best.dir + '/';
  // If the chosen folder is a web app but the root package.json holds the deps (monorepo-lite), keep root package.json too.
  const picked = files
    .filter((f) => f.path.startsWith(prefix))
    .map((f) => ({ ...f, path: f.path.slice(prefix.length) }));
  if (!picked.some((f) => f.path === 'package.json') && byPath.has('package.json')) {
    picked.push({ ...byPath.get('package.json')!, path: 'package.json' });
  }
  return { files: picked, root: best.dir };
}

interface UploadInput {
  originalname: string;
  buffer: Buffer;
  relativePath?: string;
  lastModified?: number;
}

async function readZipInto(
  buffer: Buffer,
  push: (rawPath: string, data: Buffer, mtime?: number) => void,
  budget: { declared: number },
): Promise<void> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (err) {
    throw new BuildError('upload', 'BAD_ZIP', 'The zip file could not be opened. It may be corrupt or password-protected.', {
      details: [err instanceof Error ? err.message : String(err)],
      hint: 'Re-create the zip with your system\'s "Compress" option and upload it again.',
    });
  }
  const entries = Object.values(zip.files).filter((e) => !e.dir);
  // Pre-check declared sizes before inflating anything
  let usable = 0;
  for (const entry of entries) {
    const clean = sanitizeRelativePath(entry.name);
    if (!clean) continue;
    usable++;
    const declared = (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
    if (typeof declared === 'number') {
      if (declared > LIMITS.maxSingleFileBytes) {
        throw new BuildError('upload', 'LIMIT', `File "${clean}" is larger than the ${LIMITS.maxSingleFileBytes / 1024 / 1024} MB limit.`);
      }
      budget.declared += declared;
      if (budget.declared > LIMITS.maxTotalBytes) {
        throw new BuildError('upload', 'LIMIT', `The project is larger than the ${LIMITS.maxTotalBytes / 1024 / 1024} MB limit once unzipped.`, {
          hint: 'Leave out node_modules, videos, and other large files that the app does not need.',
        });
      }
    }
  }
  if (usable > LIMITS.maxFiles) {
    throw new BuildError('upload', 'LIMIT', `The project has more than ${LIMITS.maxFiles} files.`, {
      hint: 'Leave out node_modules and build caches before zipping.',
    });
  }
  for (const entry of entries) {
    const clean = sanitizeRelativePath(entry.name);
    if (!clean) continue;
    const data = await entry.async('nodebuffer');
    push(clean, data, entry.date instanceof Date ? entry.date.getTime() : undefined);
  }
}

export async function extractFilesFromUploads(
  uploads: UploadInput[],
): Promise<{ files: VirtualFile[]; projectRoot: string }> {
  if (uploads.length === 0) {
    throw new BuildError('upload', 'NO_FILES', 'No files were uploaded.');
  }

  const seen = new Map<string, VirtualFile>();
  let totalBytes = 0;
  const budget = { declared: 0 };

  const pushSafe = (rawPath: string, data: Buffer, mtime?: number) => {
    const clean = sanitizeRelativePath(rawPath);
    if (!clean) return;
    if (data.length > LIMITS.maxSingleFileBytes) {
      throw new BuildError('upload', 'LIMIT', `File "${clean}" is larger than the ${LIMITS.maxSingleFileBytes / 1024 / 1024} MB limit.`);
    }
    const prev = seen.get(clean);
    if (prev) totalBytes -= prev.data.length;
    totalBytes += data.length;
    if (totalBytes > LIMITS.maxTotalBytes) {
      throw new BuildError('upload', 'LIMIT', `The project is larger than the ${LIMITS.maxTotalBytes / 1024 / 1024} MB limit.`, {
        hint: 'Leave out node_modules, videos, and other large files that the app does not need.',
      });
    }
    if (!prev && seen.size >= LIMITS.maxFiles) {
      throw new BuildError('upload', 'LIMIT', `The project has more than ${LIMITS.maxFiles} files.`, {
        hint: 'Leave out node_modules and build caches.',
      });
    }
    seen.set(clean, { path: clean, data, mtime });
  };

  for (const u of uploads) {
    const name = (u.relativePath || u.originalname || '').toLowerCase();
    if (name.endsWith('.zip') && (uploads.length === 1 || !name.includes('/'))) {
      await readZipInto(u.buffer, pushSafe, budget);
    } else {
      pushSafe(u.relativePath || u.originalname, u.buffer, u.lastModified);
    }
  }

  let files = Array.from(seen.values());
  if (files.length === 0) {
    throw new BuildError('upload', 'NO_FILES', 'No usable project files were found in the upload.', {
      hint: 'The upload only contained ignored folders such as node_modules or .git.',
    });
  }

  files = stripCommonRootFolder(files);
  const picked = selectProjectRoot(files);
  return { files: picked.files, projectRoot: picked.root };
}

export function slugifyAppName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .replace(/^[0-9]+/, '');
  return (slug || 'myapp').slice(0, 32);
}

const JAVA_KEYWORDS = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double else enum ' +
    'extends final finally float for goto if implements import instanceof int interface long native new ' +
    'package private protected public return short static strictfp super switch synchronized this throw ' +
    'throws transient try void volatile while true false null var record yield'
  ).split(' '),
);

export function sanitizePackageId(pkgId: string, fallbackName = 'myapp'): string {
  const cleaned = (pkgId || '')
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, '')
    .split('.')
    .filter(Boolean)
    .map((seg) => seg.replace(/^[0-9_]+/, '') || 'app')
    .map((seg) => (JAVA_KEYWORDS.has(seg) ? `${seg}app` : seg));

  if (cleaned.length < 2) {
    return `com.packapk.${slugifyAppName(fallbackName)}`;
  }
  return cleaned.join('.').slice(0, 80).replace(/\.+$/, '');
}

function titleFromFilename(name: string): string {
  return (
    name
      .replace(/^@[^/]+\//, '')
      .replace(/\.[^.]+$/, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim() || 'My App'
  );
}

const GENERIC_TITLES =
  /^(my google ai studio app|vite \+ react( \+ ts)?|vite \+ ts|vite app|react app|document|index|untitled|home|app)$/i;

function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!match) return null;
  const text = match[1].replace(/\s+/g, ' ').trim();
  if (!text || GENERIC_TITLES.test(text) || /%[A-Z_]+%/.test(text)) return null;
  return text.slice(0, 48);
}

// ---------- HTML script parsing (shared with the bundler) ----------

export interface HtmlScript {
  full: string;
  attrs: Record<string, string>;
  content: string;
}

export function parseAttrs(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText))) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

export function parseHtmlScripts(html: string): HtmlScript[] {
  const out: HtmlScript[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    out.push({ full: m[0], attrs: parseAttrs(m[1]), content: m[2] });
  }
  return out;
}

export function isExternalUrl(url: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url);
}

/** Resolve an HTML src/href to a project-relative path (no query/hash). */
export function resolveHtmlRef(ref: string, htmlFile: string): string | null {
  if (!ref || isExternalUrl(ref)) return null;
  const clean = ref.split(/[?#]/)[0];
  if (!clean) return null;
  const htmlDir = path.posix.dirname(htmlFile) === '.' ? '' : path.posix.dirname(htmlFile);
  const joined = clean.startsWith('/') ? clean.slice(1) : path.posix.join(htmlDir, clean);
  return sanitizeRelativePath(joined);
}

const SCRIPT_EXT_RE = /\.(tsx|ts|jsx|js|mjs|mts|cjs)$/i;
const SOURCE_EXT_RE = /\.(tsx|ts|jsx|mts)$/i;

/** Module entries referenced by an HTML file (local src module scripts, or TS/JSX classic scripts). */
export function htmlModuleEntries(html: string, htmlFile: string, byPath: Map<string, VirtualFile>): string[] {
  const entries: string[] = [];
  for (const s of parseHtmlScripts(html)) {
    const type = (s.attrs.type || '').toLowerCase();
    const src = s.attrs.src;
    if (!src) continue;
    const resolved = resolveHtmlRef(src, htmlFile);
    if (!resolved) continue;
    const isModule = type === 'module';
    if ((isModule && SCRIPT_EXT_RE.test(resolved)) || SOURCE_EXT_RE.test(resolved)) {
      if (byPath.has(resolved)) entries.push(resolved);
      else {
        // Vite allows /src/main.tsx from an index.html inside a sub folder; try project-root relative
        const alt = sanitizeRelativePath(src.split(/[?#]/)[0]);
        if (alt && byPath.has(alt)) entries.push(alt);
      }
    }
  }
  return entries;
}

export function htmlHasInlineModule(html: string): boolean {
  return parseHtmlScripts(html).some(
    (s) => (s.attrs.type || '').toLowerCase() === 'module' && !s.attrs.src && s.content.trim().length > 0,
  );
}

// ---------- Inspection ----------

const SOURCE_CANDIDATES = [
  'src/main.tsx',
  'src/main.ts',
  'src/main.jsx',
  'src/main.js',
  'src/index.tsx',
  'src/index.ts',
  'src/index.jsx',
  'src/index.js',
  'index.tsx',
  'main.tsx',
  'index.jsx',
  'main.jsx',
  'main.ts',
  'src/main.mjs',
  'app/main.tsx',
  'app/main.jsx',
  'src/App.tsx',
  'src/App.jsx',
  'App.tsx',
  'App.jsx',
];

const PREBUILT_DIRS = ['dist', 'build', 'out', 'www', 'docs'];

function readJson<T>(file: VirtualFile | undefined): T | null {
  if (!file) return null;
  try {
    return JSON.parse(file.data.toString('utf8').replace(/^\uFEFF/, '')) as T;
  } catch {
    return null;
  }
}

function newestMtime(files: VirtualFile[], filter: (p: string) => boolean): number {
  let max = 0;
  for (const f of files) if (f.mtime && filter(f.path)) max = Math.max(max, f.mtime);
  return max;
}

export function usesTailwindCss(text: string): boolean {
  return /@import\s+(url\()?["']tailwindcss(\/[^"']*)?["']|@tailwind\s+(base|components|utilities)|@plugin\s+["']|@theme\b/.test(
    text,
  );
}

export function inspectProject(files: VirtualFile[], uploadLabel?: string, projectRoot = ''): ProjectInspection {
  const byPath = new Map<string, VirtualFile>(files.map((f) => [f.path, f]));
  const totalBytes = files.reduce((acc, f) => acc + f.data.length, 0);
  const warnings: string[] = [];

  const pkgFile = byPath.get('package.json');
  const pkgJson = readJson<{
    name?: string;
    version?: string;
    displayName?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  }>(pkgFile);
  if (pkgFile && !pkgJson) warnings.push('package.json could not be parsed; using defaults.');

  const allDeps = { ...(pkgJson?.dependencies ?? {}), ...(pkgJson?.devDependencies ?? {}) };
  const depNames = Object.keys(allDeps);

  // HTML template
  let htmlFile = '';
  if (byPath.has('index.html')) htmlFile = 'index.html';
  else if (byPath.has('public/index.html')) htmlFile = 'public/index.html'; // Create React App
  else if (byPath.has('src/index.html')) htmlFile = 'src/index.html';
  const htmlText = htmlFile ? byPath.get(htmlFile)!.data.toString('utf8') : '';

  const htmlEntries = htmlFile ? htmlModuleEntries(htmlText, htmlFile, byPath) : [];
  const inlineModule = htmlFile ? htmlHasInlineModule(htmlText) : false;
  const candidateEntry = SOURCE_CANDIDATES.find((c) => byPath.has(c)) ?? '';

  const prebuiltDir = PREBUILT_DIRS.find((d) => byPath.has(`${d}/index.html`)) ?? '';

  const hasReact =
    depNames.includes('react') || files.some((f) => /\.(tsx|jsx)$/.test(f.path)) || /esm\.sh\/react|"react"\s*:/.test(htmlText);
  const hasVite = depNames.includes('vite') || files.some((f) => /^vite\.config\./.test(f.path));
  const hasTs = depNames.includes('typescript') || files.some((f) => /\.tsx?$/.test(f.path));
  const isCra = depNames.includes('react-scripts');
  const hasTailwind =
    depNames.includes('tailwindcss') ||
    /cdn\.tailwindcss\.com|@tailwindcss\/browser/.test(htmlText) ||
    files.some((f) => f.path.endsWith('.css') && f.data.length < 2_000_000 && usesTailwindCss(f.data.toString('utf8')));

  // Frameworks that need their own compiler
  const sfc = files.find((f) => /\.(vue|svelte|astro)$/i.test(f.path) && !f.path.startsWith(`${prebuiltDir}/`));

  let mode: ProjectMode = 'prebuilt';
  let entryFile = '';
  let detectedType = 'Static Web App';
  let sourceEntry = '';

  const sourceCapable = htmlEntries.length > 0 || inlineModule || Boolean(candidateEntry);
  if (htmlEntries.length > 0) sourceEntry = htmlEntries[0];
  else if (inlineModule) sourceEntry = htmlFile;
  else if (candidateEntry && (!htmlFile || hasReact || hasTs || isCra || !/<script\b[^>]*\bsrc=/i.test(htmlText))) {
    sourceEntry = candidateEntry;
  }

  const typeParts = () => {
    const parts: string[] = [];
    if (hasVite) parts.push('Vite');
    else if (isCra) parts.push('Create React App');
    if (hasReact) parts.push('React');
    if (hasTs) parts.push('TypeScript');
    if (hasTailwind) parts.push('Tailwind');
    return parts;
  };

  if (files.length === 1 && SCRIPT_EXT_RE.test(files[0].path)) {
    mode = 'single-script';
    entryFile = files[0].path;
    sourceEntry = entryFile;
    detectedType = /\.tsx$/i.test(entryFile)
      ? 'Single React TypeScript Component'
      : /\.jsx$/i.test(entryFile)
        ? 'Single React Component'
        : 'Single Script File';
  } else if (files.length === 1 && /\.html?$/i.test(files[0].path)) {
    mode = 'single-html';
    entryFile = files[0].path;
    detectedType = 'Single HTML File';
  } else {
    const srcStamp = newestMtime(files, (p) => /^src\//.test(p) || (SCRIPT_EXT_RE.test(p) && !p.includes('/')));
    const distStamp = prebuiltDir ? newestMtime(files, (p) => p.startsWith(`${prebuiltDir}/`)) : 0;
    const distIsStale = Boolean(prebuiltDir && sourceEntry && srcStamp && distStamp && srcStamp > distStamp + 2000);
    const preferPrebuilt = Boolean(prebuiltDir) && (!sourceEntry || Boolean(sfc) || !distIsStale);

    if (prebuiltDir && preferPrebuilt) {
      mode = 'prebuilt';
      entryFile = `${prebuiltDir}/index.html`;
      detectedType = hasReact ? `Pre-built ${hasVite ? 'Vite + ' : ''}React App` : 'Pre-built Web App';
      if (distIsStale) warnings.push(`${prebuiltDir}/ looks older than your source code.`);
    } else if (sourceEntry && sourceCapable) {
      if (sfc) {
        throw new BuildError('inspect', 'UNSUPPORTED', `${path.extname(sfc.path).slice(1)} single-file components are not supported yet.`, {
          hint: 'Run "npm run build" on your computer and upload the project including the dist/ folder (or just dist/).',
        });
      }
      mode = 'bundle-source';
      entryFile = sourceEntry;
      if (prebuiltDir && distIsStale) warnings.push(`Built from source because ${prebuiltDir}/ is older than your code.`);
      const parts = typeParts();
      detectedType = parts.length > 0 ? parts.join(' + ') : 'JavaScript Source Project';
    } else if (htmlFile && htmlFile !== 'public/index.html') {
      mode = 'prebuilt';
      entryFile = htmlFile;
      detectedType = hasReact ? 'HTML / React Web App' : 'HTML / CSS / JS Web App';
    } else {
      const anyHtml = files
        .filter((f) => /\.html?$/i.test(f.path))
        .sort((a, b) => depthOf(a.path) - depthOf(b.path) || (/index\.html?$/i.test(a.path) ? -1 : 1))[0];
      const anyScript = files.find((f) => SCRIPT_EXT_RE.test(f.path) && !/\.config\.|\.d\.ts$|\.test\.|\.spec\./.test(f.path));
      if (anyHtml) {
        mode = 'prebuilt';
        entryFile = anyHtml.path;
        detectedType = 'Static HTML App';
      } else if (anyScript) {
        mode = 'single-script';
        entryFile = anyScript.path;
        sourceEntry = anyScript.path;
        detectedType = 'Source Script';
        warnings.push(`No index.html found; wrapping ${anyScript.path} in a mobile shell.`);
      } else if (sfc) {
        throw new BuildError('inspect', 'UNSUPPORTED', 'Vue, Svelte, and Astro source projects are not supported yet.', {
          hint: 'Run "npm run build" on your computer and upload the dist/ folder instead.',
        });
      } else {
        throw new BuildError('inspect', 'NO_ENTRY', 'Could not find an index.html or a JS/TS entry file in the upload.', {
          hint: 'Upload the folder that contains index.html and package.json (or src/main.tsx), or a built dist/ folder.',
        });
      }
    }
  }

  if (depNames.includes('next') && mode === 'bundle-source') {
    warnings.push('Next.js features (server rendering, API routes, next/* imports) are not available in an APK.');
  }

  const htmlForTitle = (entryFile.endsWith('.html') ? byPath.get(entryFile) : null) ?? (htmlFile ? byPath.get(htmlFile) : null);
  const htmlTitle = htmlForTitle ? extractHtmlTitle(htmlForTitle.data.toString('utf8')) : null;
  const rawPkgName = pkgJson?.displayName || pkgJson?.name;
  const pkgName =
    rawPkgName && !/^(react-example|vite-project|my-app|react-app|app|project)$/i.test(rawPkgName)
      ? titleFromFilename(rawPkgName)
      : null;
  const fallbackName = uploadLabel ? titleFromFilename(uploadLabel) : 'My Web App';
  const suggestedAppName = (htmlTitle || pkgName || fallbackName).slice(0, 40);
  const suggestedPackageId = `com.packapk.${slugifyAppName(suggestedAppName)}`;
  const suggestedVersion =
    pkgJson?.version && /^\d+\.\d+/.test(pkgJson.version) && pkgJson.version !== '0.0.0'
      ? pkgJson.version.replace(/^v/, '').split(/[+]/)[0]
      : '1.0.0';

  const filePreview = [...files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .slice(0, 80)
    .map((f) => ({ path: f.path, size: f.data.length }));

  if (projectRoot) warnings.push(`Using the "${projectRoot}/" folder as the app.`);

  return {
    detectedType,
    mode,
    suggestedAppName,
    suggestedPackageId,
    suggestedVersion,
    entryFile,
    htmlFile,
    prebuiltDir,
    sourceEntry,
    projectRoot,
    fileCount: files.length,
    totalBytes,
    hasTailwind,
    dependencies: depNames.slice(0, 30),
    warnings,
    filePreview,
  };
}
