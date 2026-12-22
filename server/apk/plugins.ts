/**
 * esbuild plugins that make Vite / CRA style projects bundle with plain esbuild.
 */

import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';
import type * as esbuild from 'esbuild';
import { packageNameOf, PINNED_TO_SERVER, SERVER_NODE_MODULES } from './deps.js';
import { getMimeType } from './project.js';

const INNER = { packapkInner: true };
const isInner = (args: { pluginData?: unknown }) =>
  Boolean((args.pluginData as { packapkInner?: boolean } | undefined)?.packapkInner);

const RESOLVE_EXTS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.mts', '.json', '.css', '.scss'];
const INDEX_FILES = ['/index.tsx', '/index.ts', '/index.jsx', '/index.js', '/index.mjs'];

export const ASSET_EXTS = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'mp4', 'webm', 'mov',
  'glb', 'gltf', 'hdr', 'wasm', 'pdf', 'riv', 'lottie',
];
const ASSET_RE = new RegExp(`\\.(${ASSET_EXTS.join('|')})$`, 'i');
const INLINE_LIMIT = 96 * 1024;

export const NODE_BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith('_')));
/** Browser polyfill package for a Node built-in, when one exists. */
export const BUILTIN_POLYFILLS: Record<string, string> = {
  buffer: 'buffer',
  events: 'events',
  util: 'util',
  process: 'process',
  path: 'path-browserify',
  stream: 'stream-browserify',
  string_decoder: 'string_decoder',
  punycode: 'punycode',
  querystring: 'querystring-es3',
  assert: 'assert',
};

export function isInside(file: string, dir: string): boolean {
  const rel = path.relative(dir, file);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isProjectFile(file: string, workDir: string): boolean {
  return isInside(file, workDir) && !file.includes(`${path.sep}node_modules${path.sep}`);
}

function tryFile(base: string): string | null {
  for (const ext of RESOLVE_EXTS) {
    const p = base + ext;
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch {
      // continue
    }
  }
  for (const idx of INDEX_FILES) {
    const p = base + idx;
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/** Case-insensitive path lookup (projects written on Windows/macOS often have wrong import casing). */
function tryFileCaseInsensitive(absBase: string, root: string): string | null {
  const rel = path.relative(root, absBase);
  if (rel.startsWith('..')) return null;
  const segs = rel.split(path.sep).filter(Boolean);
  let cur = root;
  for (let i = 0; i < segs.length; i++) {
    const last = i === segs.length - 1;
    let entries: string[];
    try {
      entries = fs.readdirSync(cur);
    } catch {
      return null;
    }
    const want = segs[i].toLowerCase();
    let match = entries.find((e) => e.toLowerCase() === want);
    if (!match && last) {
      const hit = entries.find((e) => {
        const lower = e.toLowerCase();
        return RESOLVE_EXTS.some((ext) => ext && lower === want + ext);
      });
      if (hit) return path.join(cur, hit);
    }
    if (!match) return null;
    cur = path.join(cur, match);
  }
  return tryFile(cur);
}

// ---------------- React dedupe ----------------

export function reactDedupePlugin(): esbuild.Plugin {
  return {
    name: 'packapk-react-dedupe',
    setup(build) {
      build.onResolve({ filter: /^(react|react-dom|scheduler)(\/.*)?$/ }, async (args) => {
        if (isInner(args)) return undefined;
        const name = packageNameOf(args.path)!;
        if (!PINNED_TO_SERVER.has(name) || !fs.existsSync(path.join(SERVER_NODE_MODULES, name))) return undefined;
        const r = await build.resolve(args.path, {
          kind: args.kind,
          resolveDir: SERVER_NODE_MODULES,
          pluginData: INNER,
        });
        if (r.errors.length) return undefined;
        return { path: r.path, sideEffects: r.sideEffects, namespace: r.namespace };
      });
    },
  };
}

// ---------------- aliases ----------------

/** aliases: key -> project-relative dir (".", "src", ...). */
export function aliasPlugin(aliases: Record<string, string>, workDir: string): esbuild.Plugin {
  const entries = Object.entries(aliases)
    .map(([k, v]) => [k.replace(/\/\*?$/, ''), path.resolve(workDir, v)] as const)
    .filter(([k, v]) => k && (isInside(v, workDir) || v === workDir))
    .sort((a, b) => b[0].length - a[0].length);
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (entries.length === 0) return { name: 'packapk-alias', setup() {} };
  const filter = new RegExp(`^(${entries.map(([k]) => escape(k)).join('|')})(/|$)`);

  return {
    name: 'packapk-alias',
    setup(build) {
      build.onResolve({ filter }, (args) => {
        for (const [key, target] of entries) {
          if (args.path !== key && !args.path.startsWith(key + '/')) continue;
          const rest = args.path.slice(key.length).replace(/^\//, '');
          const [clean, query] = rest.split(/(?=[?])/);
          const hit = tryFile(path.join(target, clean ?? '')) ?? tryFileCaseInsensitive(path.join(target, clean ?? ''), workDir);
          if (hit) return query ? { path: hit, suffix: query } : { path: hit };
        }
        return undefined;
      });
    },
  };
}

// ---------------- "/foo.png" (Vite public dir & project root) ----------------

export function publicRootPlugin(workDir: string): esbuild.Plugin {
  return {
    name: 'packapk-public-root',
    setup(build) {
      build.onResolve({ filter: /^\/[^/]/ }, (args) => {
        if (path.isAbsolute(args.path) && fs.existsSync(args.path) && isInside(args.path, workDir)) return undefined;
        const [clean, query] = args.path.split(/(?=[?#])/);
        const rel = clean.replace(/^\/+/, '');
        for (const base of [path.join(workDir, 'public'), workDir]) {
          const hit = tryFile(path.join(base, rel));
          if (hit && isInside(hit, workDir)) {
            // Assets in CSS url() stay as runtime paths (public files are copied next to index.html)
            if (args.kind === 'url-token' && base.endsWith('public')) return { path: `./${rel}`, external: true };
            return query ? { path: hit, suffix: query } : { path: hit };
          }
        }
        if (args.kind === 'url-token' || args.kind === 'import-rule') return { path: `./${rel}`, external: true };
        return undefined;
      });
    },
  };
}

// ---------------- ?raw / ?url / ?inline / ?react / ?worker ----------------

export function queryPlugin(workDir: string, extraAssets: Map<string, Buffer>): esbuild.Plugin {
  return {
    name: 'packapk-query',
    setup(build) {
      build.onResolve({ filter: /\?(raw|url|inline|react|component|worker|sharedworker|import)\b/ }, async (args) => {
        const [bare, query] = args.path.split('?');
        const r = await build.resolve(bare, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: INNER });
        if (r.errors.length) return { errors: r.errors };
        return { path: r.path, namespace: 'packapk-query', pluginData: { query: query.split('&')[0] } };
      });
      build.onLoad({ filter: /.*/, namespace: 'packapk-query' }, async (args) => {
        const q = (args.pluginData as { query: string }).query;
        const buf = await fs.promises.readFile(args.path);
        const mime = getMimeType(args.path).split(';')[0];
        if (q === 'raw') return { contents: `export default ${JSON.stringify(buf.toString('utf8'))};`, loader: 'js' };
        if (q === 'inline' && /\.(css|scss|less)$/.test(args.path)) {
          return { contents: `export default ${JSON.stringify(buf.toString('utf8'))};`, loader: 'js' };
        }
        if (q === 'react' || q === 'component') return { contents: svgComponentSource(buf.toString('utf8')), loader: 'jsx', resolveDir: workDir };
        if (q === 'worker' || q === 'sharedworker') {
          return { errors: [{ text: `Web Worker imports ("?${q}") are not supported yet: ${path.basename(args.path)}` }] };
        }
        // url / inline / import
        if (q === 'inline' || buf.length <= INLINE_LIMIT) {
          return { contents: `export default ${JSON.stringify(`data:${mime};base64,${buf.toString('base64')}`)};`, loader: 'js' };
        }
        const name = `assets/${path.basename(args.path).replace(/[^\w.-]/g, '_')}`;
        extraAssets.set(name, buf);
        return { contents: `export default ${JSON.stringify(`./${name}`)};`, loader: 'js' };
      });
    },
  };
}

function svgComponentSource(svg: string): string {
  const inner = svg.replace(/<\?xml[\s\S]*?\?>/, '').replace(/<!DOCTYPE[\s\S]*?>/i, '').trim();
  return `import * as React from 'react';
const __svg = ${JSON.stringify(inner)};
const SvgComponent = React.forwardRef(function SvgComponent(props, ref) {
  const { title, className, style, width, height, ...rest } = props || {};
  return React.createElement('span', {
    ref, role: title ? 'img' : undefined, 'aria-label': title, className,
    style: Object.assign({ display: 'inline-flex', lineHeight: 0, width, height }, style),
    dangerouslySetInnerHTML: { __html: __svg.replace(/<svg/, '<svg width="100%" height="100%"') },
    ...rest,
  });
});
export default SvgComponent;
export const ReactComponent = SvgComponent;
`;
}

// ---------------- assets ----------------

export function assetPlugin(workDir: string, extraAssets: Map<string, Buffer>): esbuild.Plugin {
  return {
    name: 'packapk-assets',
    setup(build) {
      build.onResolve({ filter: ASSET_RE }, async (args) => {
        if (isInner(args) || args.namespace !== 'file' || args.kind === 'url-token' || args.kind === 'import-rule') return undefined;
        if (!/\.svg$/i.test(args.path) || !args.importer) return undefined;
        // CRA-style `import { ReactComponent as Logo } from './logo.svg'`
        try {
          const importerText = await fs.promises.readFile(args.importer, 'utf8');
          if (!/ReactComponent/.test(importerText)) return undefined;
        } catch {
          return undefined;
        }
        const r = await build.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: INNER });
        if (r.errors.length) return undefined;
        return { path: r.path, namespace: 'packapk-svgr' };
      });
      build.onLoad({ filter: /.*/, namespace: 'packapk-svgr' }, async (args) => {
        const svg = await fs.promises.readFile(args.path, 'utf8');
        const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
        return {
          contents: svgComponentSource(svg).replace('export default SvgComponent;', `export default ${JSON.stringify(url)};`),
          loader: 'jsx',
          resolveDir: workDir,
        };
      });
      build.onLoad({ filter: ASSET_RE }, async (args) => {
        if (args.namespace !== 'file') return undefined;
        const buf = await fs.promises.readFile(args.path);
        if (buf.length <= INLINE_LIMIT) return { contents: buf, loader: 'dataurl' };
        const ext = path.extname(args.path);
        const base = path.basename(args.path, ext).replace(/[^\w.-]/g, '_');
        const { createHash } = await import('node:crypto');
        const hash = createHash('sha1').update(buf).digest('hex').slice(0, 8);
        const name = `assets/${base}-${hash}${ext}`;
        extraAssets.set(name, buf);
        return { contents: `export default ${JSON.stringify(`./${name}`)};`, loader: 'js' };
      });
    },
  };
}

// ---------------- Node built-ins ----------------

export function nodeBuiltinsPlugin(
  declaredDeps: Set<string>,
  warnings: string[],
  record?: (name: string) => void,
): esbuild.Plugin {
  return {
    name: 'packapk-node-builtins',
    setup(build) {
      build.onResolve({ filter: /^[a-z_:/]+$/ }, async (args) => {
        if (isInner(args)) return undefined;
        const raw = args.path.startsWith('node:') ? args.path.slice(5) : args.path;
        const top = raw.split('/')[0];
        if (!NODE_BUILTINS.has(raw) && !NODE_BUILTINS.has(top)) return undefined;
        // A real npm package with the same name (e.g. "buffer", "events") that the project depends on
        if (!args.path.startsWith('node:') && declaredDeps.has(top)) return undefined;
        const poly = BUILTIN_POLYFILLS[raw];
        if (poly) {
          record?.(poly);
          const r = await build.resolve(poly === 'process' ? 'process/browser.js' : poly, {
            kind: args.kind,
            resolveDir: args.resolveDir,
            pluginData: INNER,
          });
          if (!r.errors.length) return { path: r.path, sideEffects: r.sideEffects };
        }
        if (!record) {
          const msg = `Node.js module "${raw}" is not available in the browser; it was replaced with an empty stub.`;
          if (!warnings.includes(msg)) warnings.push(msg);
        }
        return { path: raw, namespace: 'packapk-node-stub' };
      });
      build.onLoad({ filter: /.*/, namespace: 'packapk-node-stub' }, () => ({
        contents: 'module.exports = {};',
        loader: 'js',
      }));
    },
  };
}

// ---------------- react-router: BrowserRouter -> HashRouter ----------------

export function routerAdapterPlugin(workDir: string): esbuild.Plugin {
  return {
    name: 'packapk-router-adapter',
    setup(build) {
      build.onResolve({ filter: /^react-router(-dom)?$/ }, async (args) => {
        if (isInner(args) || !args.importer || !isProjectFile(args.importer, workDir)) return undefined;
        const r = await build.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: INNER });
        if (r.errors.length) return undefined;
        return { path: r.path, namespace: 'packapk-router', pluginData: { real: r.path } };
      });
      build.onLoad({ filter: /.*/, namespace: 'packapk-router' }, async (args) => {
        const real = (args.pluginData as { real: string }).real;
        let text = '';
        try {
          text = await fs.promises.readFile(real, 'utf8');
        } catch {
          // ignore
        }
        const reexportsAll = /export\s*\*\s*from/.test(text);
        const exportsName = (name: string) =>
          reexportsAll ||
          new RegExp(`export\\s*\\{[^}]*\\b${name}\\b|export\\s+(?:function|const|let|var|class)\\s+${name}\\b`).test(text);
        const lines = [`export * from ${JSON.stringify(real)};`];
        if (exportsName('HashRouter')) lines.push(`export { HashRouter as BrowserRouter } from ${JSON.stringify(real)};`);
        if (exportsName('createHashRouter')) lines.push(`export { createHashRouter as createBrowserRouter } from ${JSON.stringify(real)};`);
        return { contents: lines.join('\n'), loader: 'js', resolveDir: path.dirname(real) };
      });
    },
  };
}

// ---------------- project sources: .js as JSX, import.meta.glob ----------------

function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      re += `(?:${glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|')})`;
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function listFiles(dir: string, root: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '__packapk_out__') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(full, root, out);
    else out.push(path.relative(root, full).replace(/\\/g, '/'));
  }
  return out;
}

/** Expand Vite's import.meta.glob() into static imports. */
export function transformImportMetaGlob(code: string, fileAbs: string, workDir: string): string {
  if (!code.includes('import.meta.glob')) return code;
  const fileDir = path.dirname(fileAbs);
  let all: string[] | null = null;
  let counter = 0;
  const hoisted: string[] = [];
  const out = code.replace(
    /import\.meta\.glob(?:<[^>()]*>)?\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)\s*(?:,\s*(\{[^)]*\}))?\s*\)/g,
    (_m, patArg: string, optArg?: string) => {
      all ??= listFiles(workDir, workDir);
      const patterns = Array.from(patArg.matchAll(/['"`]([^'"`]+)['"`]/g)).map((m) => m[1]);
      const eager = /eager\s*:\s*true/.test(optArg ?? '');
      const importName = optArg?.match(/import\s*:\s*['"]([^'"]+)['"]/)?.[1];
      const query = optArg?.match(/query\s*:\s*['"]([^'"]+)['"]/)?.[1] ?? (/as\s*:\s*['"]raw['"]/.test(optArg ?? '') ? '?raw' : '');
      const positives = patterns.filter((p) => !p.startsWith('!'));
      const negatives = patterns.filter((p) => p.startsWith('!')).map((p) => p.slice(1));
      const toRoot = (p: string) =>
        p.startsWith('/') ? p.slice(1) : path.relative(workDir, path.resolve(fileDir, p)).replace(/\\/g, '/');
      const posRe = positives.map((p) => globToRegExp(toRoot(p)));
      const negRe = negatives.map((p) => globToRegExp(toRoot(p)));
      const matches = all.filter((f) => posRe.some((r) => r.test(f)) && !negRe.some((r) => r.test(f))).sort();
      const props = matches.map((f) => {
        const abs = path.join(workDir, f);
        let key = path.relative(fileDir, abs).replace(/\\/g, '/');
        if (!key.startsWith('.')) key = `./${key}`;
        if (positives.some((p) => p.startsWith('/'))) key = `/${f}`;
        const spec = JSON.stringify(abs.replace(/\\/g, '/') + (query ? (query.startsWith('?') ? query : `?${query}`) : ''));
        if (eager) {
          const id = `__pk_glob_${counter++}`;
          if (importName === 'default') hoisted.push(`import ${id} from ${spec};`);
          else if (importName) hoisted.push(`import { ${importName} as ${id} } from ${spec};`);
          else if (query === '?raw' || query === 'raw') hoisted.push(`import ${id} from ${spec};`);
          else hoisted.push(`import * as ${id} from ${spec};`);
          return `${JSON.stringify(key)}: ${id}`;
        }
        const pick = importName ? `.then((m) => m[${JSON.stringify(importName)}])` : query.includes('raw') ? '.then((m) => m.default)' : '';
        return `${JSON.stringify(key)}: () => import(${spec})${pick}`;
      });
      return `({${props.join(', ')}})`;
    },
  );
  return hoisted.length ? `${hoisted.join('\n')}\n${out}` : out;
}

/** `new URL('./img.png', import.meta.url)` -> imported asset URL (Vite semantics); other import.meta.url -> page URL. */
export function transformImportMetaUrl(code: string): string {
  if (!code.includes('import.meta.url')) return code;
  let n = 0;
  const hoisted: string[] = [];
  let out = code.replace(
    /new\s+URL\(\s*(['"])([^'"$]+)\1\s*,\s*import\.meta\.url\s*\)/g,
    (m, _q: string, rel: string) => {
      if (/^(?:[a-z]+:|\/\/)/i.test(rel)) return m;
      const id = `__pk_url_${n++}`;
      const spec = rel.startsWith('.') || rel.startsWith('/') ? rel : `./${rel}`;
      hoisted.push(`import ${id} from ${JSON.stringify(`${spec}?url`)};`);
      return `new URL(${id}, document.baseURI)`;
    },
  );
  out = out.replace(/\bimport\.meta\.url\b/g, 'document.baseURI');
  return hoisted.length ? `${hoisted.join('\n')}\n${out}` : out;
}

export function sourcePlugin(workDir: string): esbuild.Plugin {
  return {
    name: 'packapk-source',
    setup(build) {
      build.onLoad({ filter: /\.(m?js|cjs|jsx|tsx?|mts|cts)$/ }, async (args) => {
        if (args.namespace !== 'file' || !isProjectFile(args.path, workDir)) return undefined;
        let code = await fs.promises.readFile(args.path, 'utf8');
        const ext = path.extname(args.path).slice(1);
        code = transformImportMetaGlob(code, args.path, workDir);
        code = transformImportMetaUrl(code);
        const loader: esbuild.Loader =
          ext === 'tsx' ? 'tsx' : ext === 'ts' || ext === 'mts' || ext === 'cts' ? 'ts' : 'jsx'; // CRA puts JSX in .js
        return { contents: code, loader, resolveDir: path.dirname(args.path) };
      });
    },
  };
}

// ---------------- fallbacks: wrong letter case, baseUrl-style bare imports ----------------

export function fallbackResolvePlugin(
  workDir: string,
  warnings: string[],
  opts: { record?: (name: string) => void } = {},
): esbuild.Plugin {
  const warnOnce = (msg: string) => {
    if (!warnings.includes(msg)) warnings.push(msg);
  };
  return {
    name: 'packapk-fallback-resolve',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (isInner(args) || args.namespace !== 'file' || args.kind === 'entry-point') return undefined;
        if (/^(data:|https?:|\/\/)/.test(args.path)) return { path: args.path, external: true };
        const importerInProject = !args.importer || isProjectFile(args.importer, workDir);
        const isRelative = args.path.startsWith('.') || path.isAbsolute(args.path);
        const pkg = isRelative ? null : packageNameOf(args.path);

        // Scan mode: never crawl node_modules, just record which packages the project imports
        if (opts.record && !importerInProject) return { path: args.path, external: true };

        const r = await build.resolve(args.path, {
          kind: args.kind,
          resolveDir: args.resolveDir,
          importer: args.importer,
          namespace: args.namespace,
          pluginData: INNER,
        });
        if (r.errors.length === 0 && !r.external) {
          if (opts.record && pkg && !isProjectFile(r.path, workDir)) {
            opts.record(args.path);
            return { path: args.path, external: true };
          }
          return { path: r.path, namespace: r.namespace, sideEffects: r.sideEffects, suffix: r.suffix, pluginData: r.pluginData };
        }
        if (r.external) return { path: r.path, external: true };

        if (isRelative && importerInProject) {
          const [clean, query] = args.path.split(/(?=[?#])/);
          const hit = tryFileCaseInsensitive(path.resolve(args.resolveDir, clean), workDir);
          if (hit) {
            warnOnce(`Import "${args.path}" has the wrong letter case (file is ${path.relative(workDir, hit).replace(/\\/g, '/')}); fixed automatically.`);
            return query ? { path: hit, suffix: query } : { path: hit };
          }
        }
        if (!isRelative && importerInProject) {
          // jsconfig/tsconfig baseUrl-style imports: "components/Button" -> src/components/Button
          for (const base of [path.join(workDir, 'src'), workDir]) {
            const hit = tryFile(path.join(base, args.path)) ?? tryFileCaseInsensitive(path.join(base, args.path), workDir);
            if (hit && isProjectFile(hit, workDir)) return { path: hit };
          }
          if (opts.record && pkg) {
            opts.record(args.path);
            return { path: args.path, external: true };
          }
        }
        if (opts.record) return { path: args.path, external: true };
        return undefined;
      });
    },
  };
}
