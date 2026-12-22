/**
 * Web project bundler: turns an uploaded project into Android WebView assets (assets/www/).
 *
 * Pipelines:
 *  - source:  React / Vite / CRA / TS / JSX / plain ES modules -> esbuild (+ on-demand npm deps, Tailwind, Sass)
 *  - static:  pre-built dist/ or plain HTML; local module scripts are re-bundled to classic scripts
 * Each pipeline falls back to the other when the project has both and the first one fails.
 *
 * Never runs project npm scripts or executes project config files.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { BuildError, esbuildFailureToBuildError, toBuildError, unresolvedSpecifiers, type BuildStage } from './errors.js';
import {
  getMimeType,
  htmlModuleEntries,
  parseHtmlScripts,
  resolveHtmlRef,
  sanitizeRelativePath,
  usesTailwindCss,
  type ProjectInspection,
  type VirtualFile,
} from './project.js';
import {
  extractViteAliases,
  extractViteDefines,
  loadEnvFiles,
  parseConfigObject,
  resolveTsconfig,
} from './config.js';
import { ensureDependencies, packageNameOf, versionsFromImportMap, type DependencyRequest } from './deps.js';
import { cssPlugin, getTailwindPkgDir, hoistCssImports, tailwindConfigToCss, tailwindPluginsInText, type CssContext } from './css.js';
import {
  aliasPlugin,
  assetPlugin,
  fallbackResolvePlugin,
  NODE_BUILTINS,
  nodeBuiltinsPlugin,
  publicRootPlugin,
  queryPlugin,
  reactDedupePlugin,
  routerAdapterPlugin,
  sourcePlugin,
  ASSET_EXTS,
} from './plugins.js';
import {
  BASE_STYLE,
  DEFAULT_SHELL,
  ensureMobileMeta,
  escapeInlineScript,
  escapeInlineStyle,
  injectBeforeBodyEnd,
  injectIntoHead,
  makeLocalRefResolver,
  replaceHtmlEnv,
  rewriteCssLocalRefs,
  rewriteHtmlLocalRefs,
  stripCrossorigin,
  stripForBundling,
} from './html.js';

export {
  extractFilesFromUploads,
  getMimeType,
  inspectProject,
  sanitizePackageId,
  sanitizeRelativePath,
  slugifyAppName,
  type ProjectInspection,
  type VirtualFile,
} from './project.js';

export interface BundledAsset {
  zipPath: string; // relative to assets/www/
  data: Buffer;
}

export type ProgressFn = (stage: BuildStage, message: string) => void;

export interface BundleResult {
  assets: BundledAsset[];
  previewHtml: string;
  bundleWarnings: string[];
}

const BUILD_TARGET = ['es2020', 'chrome80'];
const INLINE_JS_LIMIT = 8 * 1024 * 1024;
/** Never ship these into the APK. */
const PRIVATE_FILE_RE = /(^|\/)(\.env(\..*)?|\.npmrc|\.git[^/]*|id_rsa[^/]*|[^/]*\.pem|[^/]*\.key)$/i;
const PRIVATE_SOURCE_MAP_RE = /\.map$/i;

// ---------------- helpers ----------------

async function writeWorkDir(files: VirtualFile[], prefix: string): Promise<string> {
  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  // realpath: macOS /var -> /private/var, Windows 8.3 short names
  const real = await fs.promises.realpath(workDir);
  for (const f of files) {
    const dest = path.resolve(real, f.path);
    if (!dest.startsWith(real + path.sep)) continue;
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, f.data);
  }
  return real;
}

function addWarn(list: string[], msg: string) {
  if (msg && !list.includes(msg)) list.push(msg);
}

/** Rewrite "/assets/x.png" string literals in JS when that file ships in assets/www. */
function rewriteRootRefsInJs(js: string, existing: Set<string>): string {
  if (existing.size === 0) return js;
  const resolve = makeLocalRefResolver(existing);
  return js.replace(/(["'`])\/([^"'`\s\\<>]{1,300}?)\1/g, (full, quote: string, rel: string) => {
    const clean = rel.split(/[?#]/)[0];
    if (!clean || !/\.[a-z0-9]{2,5}$/i.test(clean)) return full;
    let hit = existing.has(clean);
    if (!hit) {
      const segs = clean.split('/');
      for (let i = 1; i < segs.length && !hit; i++) hit = existing.has(segs.slice(i).join('/'));
    }
    if (!hit) return full;
    const r = resolve(`/${rel}`);
    return r ? `${quote}${r}${quote}` : full;
  });
}

function ensureMountPoint(html: string, js: string): string {
  for (const id of ['root', 'app']) {
    const usesId = new RegExp(`getElementById\\(\\s*["']${id}["']\\s*\\)|querySelector\\(\\s*["']#${id}["']\\s*\\)`).test(js);
    const hasId = new RegExp(`\\bid\\s*=\\s*["']?${id}\\b`).test(html);
    if (usesId && !hasId) {
      html = /<body\b[^>]*>/i.test(html)
        ? html.replace(/<body\b([^>]*)>/i, `<body$1>\n  <div id="${id}"></div>`)
        : injectBeforeBodyEnd(html, `<div id="${id}"></div>`);
    }
  }
  return html;
}

function looksLikeBareComponent(text: string): boolean {
  return (
    /export\s+default\s+/.test(text) &&
    !/createRoot|ReactDOM\.render|hydrateRoot|\brender\s*\(\s*</.test(text) &&
    !/document\.(getElementById|querySelector|body)/.test(text)
  );
}

function isTlaError(err: unknown): boolean {
  const errors = (err as { errors?: esbuild.Message[] })?.errors ?? [];
  return errors.some((e) => /Top-level await is currently not supported|top-level await/i.test(e.text));
}

function isTargetError(err: unknown): boolean {
  const errors = (err as { errors?: esbuild.Message[] })?.errors ?? [];
  return errors.length > 0 && errors.every((e) => /is not available in the configured target environment/.test(e.text));
}

const TAILWIND_SPECIFIER_RE = /^(tailwindcss|@tailwindcss\/)/;

// ---------------- source pipeline ----------------

interface SourceContext {
  files: VirtualFile[];
  inspection: ProjectInspection;
  appName: string;
  themeColor: string;
  warnings: string[];
  progress: ProgressFn;
}

async function bundleSource(ctx: SourceContext): Promise<BundleResult> {
  const { files, inspection, warnings, progress } = ctx;
  const byPath = new Map(files.map((f) => [f.path, f]));
  const workDir = await writeWorkDir(files, 'packapk-src-');
  const outDir = path.join(workDir, '__packapk_out__');

  try {
    // ---- configuration (read statically) ----
    const pkg = (() => {
      try {
        return JSON.parse(byPath.get('package.json')?.data.toString('utf8') ?? '{}') as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
      } catch {
        return {};
      }
    })();
    const deps = pkg.dependencies ?? {};
    const devDeps = pkg.devDependencies ?? {};
    const declared = new Set([...Object.keys(deps), ...Object.keys(devDeps)]);

    const env = loadEnvFiles(files);
    const viteConfigFile = files.find((f) => /^vite\.config\.(ts|js|mjs|mts|cjs|cts)$/.test(f.path));
    const viteConfigText = viteConfigFile?.data.toString('utf8') ?? '';
    const viteAliases = extractViteAliases(viteConfigText);
    const viteDefines = extractViteDefines(viteConfigText, env);

    const tsconfig = resolveTsconfig(files, workDir);
    let tsconfigPath: string | undefined;
    if (tsconfig) {
      tsconfigPath = path.join(workDir, '__packapk_tsconfig__.json');
      const co = { ...tsconfig.compilerOptions };
      // esbuild + Vite always use the automatic JSX runtime for React projects
      if (co.jsx === 'react' || co.jsx === 'preserve' || co.jsx === 'react-native') delete co.jsx;
      await fs.promises.writeFile(tsconfigPath, JSON.stringify({ compilerOptions: co }, null, 2));
    }
    const jsxImportSource = tsconfig?.compilerOptions.jsxImportSource;

    // Default aliases most templates rely on (only when not configured)
    const aliases: Record<string, string> = { ...viteAliases };
    const hasPathAlias = (k: string) => Boolean(tsconfig?.compilerOptions.paths?.[`${k}/*`] || aliases[k]);
    if (!hasPathAlias('@')) aliases['@'] = fs.existsSync(path.join(workDir, 'src')) ? 'src' : '.';
    if (!hasPathAlias('~')) aliases['~'] = fs.existsSync(path.join(workDir, 'src')) ? 'src' : '.';
    // "@/x" where @ was mapped to "." but code lives in src/ – the alias plugin tries both
    const aliasPlugins = [aliasPlugin(aliases, workDir)];
    if (aliases['@'] === '.' && fs.existsSync(path.join(workDir, 'src'))) aliasPlugins.push(aliasPlugin({ '@': 'src' }, workDir));

    // ---- HTML template & entries ----
    const htmlFile = inspection.htmlFile;
    const htmlDir = htmlFile ? path.posix.dirname(htmlFile) : '.';
    const templateRaw = htmlFile ? byPath.get(htmlFile)!.data.toString('utf8') : DEFAULT_SHELL;
    const template = replaceHtmlEnv(templateRaw, env);

    const moduleEntries = htmlFile ? htmlModuleEntries(template, htmlFile, byPath) : [];
    const moduleSet = new Set(moduleEntries);
    const twEngine = Boolean(getTailwindPkgDir());
    const stripped = stripForBundling(template, {
      isModuleEntry: (src) => {
        const r = resolveHtmlRef(src, htmlFile || 'index.html');
        const alt = sanitizeRelativePath(src.split(/[?#]/)[0]);
        return Boolean((r && moduleSet.has(r)) || (alt && moduleSet.has(alt)));
      },
      resolveLocal: (href) => {
        const r = resolveHtmlRef(href, htmlFile || 'index.html');
        if (r && byPath.has(r)) return r;
        const alt = sanitizeRelativePath(href.split(/[?#]/)[0]);
        return alt && byPath.has(alt) ? alt : null;
      },
      dropTailwindCdn: twEngine,
    });

    const entryImports: string[] = [];
    for (const css of stripped.stylesheets) entryImports.push(path.join(workDir, css));

    const scriptEntries: string[] = moduleEntries.map((e) => path.join(workDir, e));
    stripped.inlineModules.forEach((code, i) => {
      const p = path.join(workDir, htmlDir === '.' ? '' : htmlDir, `__packapk_inline_${i}__.tsx`);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, code);
      scriptEntries.push(p);
    });
    if (scriptEntries.length === 0) {
      const entry = inspection.sourceEntry || inspection.entryFile;
      if (!entry || !byPath.has(entry)) {
        throw new BuildError('bundle', 'NO_ENTRY', `Entry file "${entry || '(none)'}" could not be found.`);
      }
      scriptEntries.push(path.join(workDir, entry));
    }

    // Bare `export default function App()` with nothing that mounts it -> add a React root
    if (scriptEntries.length === 1) {
      const text = fs.readFileSync(scriptEntries[0], 'utf8');
      if (/\.(tsx|jsx|js)$/.test(scriptEntries[0]) && looksLikeBareComponent(text) && /react|jsx|<[A-Z]/i.test(text)) {
        const wrapper = path.join(workDir, '__packapk_mount__.tsx');
        const rel = './' + path.relative(workDir, scriptEntries[0]).replace(/\\/g, '/').replace(/\.(tsx?|jsx?)$/, '');
        fs.writeFileSync(
          wrapper,
          `import { createRoot } from 'react-dom/client';
import App from ${JSON.stringify(rel)};
const el = document.getElementById('root') || document.getElementById('app') || (() => {
  const d = document.createElement('div'); d.id = 'root'; document.body.appendChild(d); return d;
})();
createRoot(el).render(<App />);
`,
        );
        scriptEntries[0] = wrapper;
      }
    }

    // ---- Tailwind setup ----
    const twConfigFile = files.find((f) => /^tailwind\.config\.(js|cjs|mjs|ts|cts|mts)$/.test(f.path));
    const twConfigText = twConfigFile?.data.toString('utf8') ?? '';
    const cssTexts = files
      .filter((f) => /\.(css|scss|sass|less)$/.test(f.path) && f.data.length < 2_000_000)
      .map((f) => f.data.toString('utf8'));
    const anyCssUsesTailwind = cssTexts.some((t) => usesTailwindCss(t));
    const twTheme = tailwindConfigToCss(parseConfigObject(twConfigText) ?? parseConfigObject(stripped.tailwindCdnConfig));
    const twMajor = Number(String(deps.tailwindcss ?? devDeps.tailwindcss ?? '').match(/\d+/)?.[0] ?? 0);
    const v3 =
      twMajor === 3 ||
      cssTexts.some((t) => /@tailwind\s+(base|components|utilities)/.test(t)) ||
      (stripped.hadTailwindCdn && !/@tailwindcss\/browser/.test(template)) ||
      (Boolean(twConfigFile) && !cssTexts.some((t) => /@import\s+["']tailwindcss["']/.test(t)));
    const twPlugins = tailwindPluginsInText([twConfigText, stripped.tailwindCdnConfig, ...cssTexts].join('\n'));
    const needsTailwindEntry = twEngine && (stripped.hadTailwindCdn || (inspection.hasTailwind && !anyCssUsesTailwind));
    if (needsTailwindEntry) {
      const twEntry = path.join(workDir, '__packapk_tailwind__.css');
      await fs.promises.writeFile(twEntry, '@import "tailwindcss";\n');
      entryImports.unshift(twEntry);
    }
    if (stripped.hadTailwindCdn && twEngine) addWarn(warnings, 'Tailwind CDN script replaced with locally compiled CSS so the app works offline.');

    const virtualEntry = path.join(workDir, '__packapk_entry__.js');
    await fs.promises.writeFile(
      virtualEntry,
      [...entryImports, ...scriptEntries].map((p) => `import ${JSON.stringify(p.replace(/\\/g, '/'))};`).join('\n') + '\n',
    );

    // ---- pass 1: scan imports (fast, no npm) ----
    progress('dependencies', 'Scanning imports');
    const recorded = new Set<string>();
    const polyfills = new Set<string>();
    const record = (spec: string) => {
      const name = packageNameOf(spec);
      if (name && !TAILWIND_SPECIFIER_RE.test(spec)) recorded.add(name);
    };
    const emptyAssetLoaders = Object.fromEntries(ASSET_EXTS.map((e) => [`.${e}`, 'empty' as esbuild.Loader]));
    try {
      await esbuild.build({
        entryPoints: [virtualEntry],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        target: 'esnext',
        outdir: outDir,
        logLevel: 'silent',
        jsx: 'automatic',
        ...(jsxImportSource ? { jsxImportSource } : {}),
        ...(tsconfigPath ? { tsconfig: tsconfigPath } : {}),
        loader: {
          ...emptyAssetLoaders,
          '.scss': 'empty',
          '.sass': 'empty',
          '.less': 'empty',
          '.txt': 'empty',
          '.md': 'empty',
          '.html': 'empty',
          '.csv': 'empty',
          '.yaml': 'empty',
          '.yml': 'empty',
        },
        plugins: [
          {
            name: 'packapk-scan-query',
            setup(build) {
              build.onResolve({ filter: /\?/ }, (args) => {
                if (/\?(react|component)\b/.test(args.path)) recorded.add('react');
                return { path: args.path, external: true };
              });
            },
          },
          ...aliasPlugins,
          publicRootPlugin(workDir),
          nodeBuiltinsPlugin(declared, warnings, (poly) => polyfills.add(poly)),
          sourcePlugin(workDir),
          fallbackResolvePlugin(workDir, warnings, { record }),
        ],
      });
    } catch (err) {
      // Syntax errors and missing local files surface here, before any slow npm install
      const be = esbuildFailureToBuildError(err, workDir);
      if (be.code === 'SYNTAX' || be.code === 'MISSING_DEPENDENCY') throw be;
      // Anything else: let the real build report it
    }

    // ---- dependencies ----
    const importMapVersions = versionsFromImportMap(templateRaw);
    const rangeOf = (name: string) => deps[name] ?? devDeps[name] ?? importMapVersions[name] ?? '';
    const requests = new Map<string, DependencyRequest>();
    const want = (name: string, force = false) => {
      if (!name || (!force && NODE_BUILTINS.has(name) && !declared.has(name))) return;
      if (TAILWIND_SPECIFIER_RE.test(name) && !twPlugins.includes(name)) return;
      requests.set(name, { name, range: rangeOf(name) });
    };
    recorded.forEach((n) => want(n));
    polyfills.forEach((n) => want(n, true));
    twPlugins.forEach((n) => want(n));
    if (files.some((f) => /\.(scss|sass)$/.test(f.path))) want('sass');
    if (files.some((f) => /\.less$/.test(f.path))) want('less');
    // Packages only referenced from CSS (fonts, icon sets, ...)
    const allCss = cssTexts.join('\n');
    for (const name of Object.keys(deps)) {
      if (!requests.has(name) && allCss.includes(name)) want(name);
    }

    progress('dependencies', requests.size ? `Resolving ${requests.size} package${requests.size === 1 ? '' : 's'}` : 'No npm packages needed');
    let install = await ensureDependencies(Array.from(requests.values()), (m) => progress('dependencies', m));
    install.warnings.forEach((w) => addWarn(warnings, w));

    // ---- pass 2: real build ----
    progress('bundle', 'Compiling app code');
    const extraAssets = new Map<string, Buffer>();
    const publicEnv: Record<string, string> = { NODE_ENV: 'production' };
    for (const [k, v] of Object.entries(env)) if (/^(VITE_|REACT_APP_|PUBLIC_)/.test(k)) publicEnv[k] = v;
    const importMetaEnv = { MODE: 'production', BASE_URL: './', PROD: true, DEV: false, SSR: false, ...publicEnv };
    const define: Record<string, string> = {
      'process.env.NODE_ENV': '"production"',
      'process.env': JSON.stringify(publicEnv),
      global: 'globalThis',
      'import.meta.env': JSON.stringify(importMetaEnv),
      'import.meta.hot': 'undefined',
    };
    for (const [k, v] of Object.entries(importMetaEnv)) define[`import.meta.env.${k}`] = JSON.stringify(v);
    for (const [k, v] of Object.entries(publicEnv)) define[`process.env.${k}`] = JSON.stringify(v);
    Object.assign(define, viteDefines);
    const embeddedSecrets = Object.keys(viteDefines).filter((k) => /KEY|SECRET|TOKEN/i.test(k));
    if (embeddedSecrets.length) {
      addWarn(warnings, `vite.config defines ${embeddedSecrets.join(', ')}; the value is embedded in the APK like a normal Vite build. Anyone with the APK can read it.`);
    }

    const cssCtx: CssContext = {
      workDir,
      nodePaths: install.nodePaths,
      warnings,
      themeCss: twTheme.css,
      v3,
      plugins: twPlugins,
    };

    const runBuild = (format: 'iife' | 'esm', target: string[] | string) =>
      esbuild.build({
        entryPoints: { app: virtualEntry },
        bundle: true,
        format,
        platform: 'browser',
        target,
        minify: true,
        write: false,
        outdir: outDir,
        charset: 'utf8',
        legalComments: 'none',
        jsx: 'automatic',
        ...(jsxImportSource ? { jsxImportSource } : {}),
        ...(tsconfigPath ? { tsconfig: tsconfigPath } : {}),
        nodePaths: cssCtx.nodePaths,
        mainFields: ['browser', 'module', 'main'],
        conditions: ['browser', 'module', 'production'],
        resolveExtensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.mts', '.cts', '.json', '.css'],
        define,
        loader: {
          '.txt': 'text',
          '.md': 'text',
          '.csv': 'text',
          '.yaml': 'text',
          '.yml': 'text',
          '.html': 'text',
          '.glsl': 'text',
          '.frag': 'text',
          '.vert': 'text',
          '.node': 'empty',
        },
        logLevel: 'silent',
        logOverride: { 'empty-import-meta': 'silent', 'direct-eval': 'silent', 'commonjs-variable-in-esm': 'silent' },
        plugins: [
          reactDedupePlugin(),
          routerAdapterPlugin(workDir),
          queryPlugin(workDir, extraAssets),
          ...aliasPlugins,
          publicRootPlugin(workDir),
          nodeBuiltinsPlugin(declared, warnings),
          assetPlugin(workDir, extraAssets),
          cssPlugin(cssCtx),
          sourcePlugin(workDir),
          fallbackResolvePlugin(workDir, warnings),
        ],
      });

    let format: 'iife' | 'esm' = 'iife';
    let target: string[] | string = BUILD_TARGET;
    let result: esbuild.BuildResult<{ write: false }> | null = null;
    let retriedDeps = false;
    for (let attempt = 0; attempt < 5 && !result; attempt++) {
      try {
        result = await runBuild(format, target);
      } catch (err) {
        if (format === 'iife' && isTlaError(err)) {
          format = 'esm';
          target = ['es2022', 'chrome89'];
          continue;
        }
        if (target !== 'esnext' && isTargetError(err)) {
          target = 'esnext';
          continue;
        }
        const missing = unresolvedSpecifiers((err as { errors?: esbuild.Message[] }).errors)
          .map((s) => packageNameOf(s))
          .filter((n): n is string => Boolean(n) && !requests.has(n!));
        if (!retriedDeps && missing.length) {
          retriedDeps = true;
          missing.forEach((n) => want(n));
          progress('dependencies', `Installing ${missing.join(', ')}`);
          install = await ensureDependencies(Array.from(requests.values()), (m) => progress('dependencies', m));
          install.warnings.forEach((w) => addWarn(warnings, w));
          cssCtx.nodePaths = install.nodePaths;
          continue;
        }
        throw esbuildFailureToBuildError(err, workDir);
      }
    }
    if (!result) throw new BuildError('bundle', 'BUNDLE', 'Bundling did not produce any output.');
    for (const w of result.warnings ?? []) {
      if (/will always be undefined|Import ".*" will always be undefined/.test(w.text)) {
        addWarn(warnings, `${w.location?.file ? path.basename(w.location.file) + ': ' : ''}${w.text}`.slice(0, 200));
      }
    }

    let js = '';
    let css = '';
    for (const out of result.outputFiles) {
      const rel = path.relative(outDir, out.path).replace(/\\/g, '/');
      if (rel === 'app.js') js = out.text;
      else if (rel === 'app.css') css = out.text;
      else if (rel && !rel.startsWith('..')) extraAssets.set(rel, Buffer.from(out.contents));
    }
    if (format === 'esm') addWarn(warnings, 'Your code uses top-level await, so it was bundled as an inline ES module.');

    // ---- assets ----
    progress('package', 'Collecting assets');
    const assets = new Map<string, Buffer>();
    for (const f of files) {
      if (PRIVATE_FILE_RE.test(f.path)) continue;
      if (f.path.startsWith('public/')) {
        const rel = f.path.slice('public/'.length);
        if (rel && rel !== 'index.html') assets.set(rel, f.data);
      } else if (f.path.startsWith('src/assets/') || f.path.startsWith('assets/')) {
        assets.set(f.path, f.data);
      }
    }
    // Files the HTML references directly (favicons, images, classic scripts)
    for (const m of stripped.html.matchAll(/\s(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi)) {
      const r = resolveHtmlRef(m[1], htmlFile || 'index.html');
      if (r && byPath.has(r) && !PRIVATE_FILE_RE.test(r) && !/\.(tsx?|jsx|mts)$/.test(r)) {
        const rel = r.startsWith('public/') ? r.slice(7) : r;
        if (!assets.has(rel)) assets.set(rel, byPath.get(r)!.data);
      }
    }
    for (const [k, v] of extraAssets) assets.set(k, v);
    const existing = new Set(assets.keys());

    js = rewriteRootRefsInJs(js, existing);
    css = hoistCssImports(rewriteCssLocalRefs(css, existing));

    // ---- HTML ----
    let html = stripped.html;
    html = rewriteHtmlLocalRefs(html, existing);
    html = stripCrossorigin(html);
    html = ensureMountPoint(html, js);
    html = ensureMobileMeta(html, ctx.appName, ctx.themeColor);
    html = html.replace(/(<script data-packapk="shim">[\s\S]*?<\/script>)/, `$1\n  ${BASE_STYLE}`);
    if (css.trim()) html = injectIntoHead(html, `<style data-packapk="app">\n${escapeInlineStyle(css)}\n</style>`, 'end');

    if (format === 'esm') {
      html = injectBeforeBodyEnd(html, `<script type="module">\n${escapeInlineScript(js)}\n</script>`);
    } else if (js.length > INLINE_JS_LIMIT) {
      assets.set('app.js', Buffer.from(js, 'utf8'));
      html = injectBeforeBodyEnd(html, `<script src="./app.js"></script>`);
    } else {
      html = injectBeforeBodyEnd(html, `<script>\n${escapeInlineScript(js)}\n</script>`);
    }

    const out: BundledAsset[] = [{ zipPath: 'index.html', data: Buffer.from(html, 'utf8') }];
    for (const [zipPath, data] of assets) if (zipPath !== 'index.html') out.push({ zipPath, data });
    return { assets: out, previewHtml: html, bundleWarnings: warnings };
  } finally {
    fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------- static / pre-built pipeline ----------------

async function bundleStatic(
  files: VirtualFile[],
  entryHtml: string,
  appName: string,
  themeColor: string,
  warnings: string[],
  progress: ProgressFn,
): Promise<BundleResult> {
  const entryDir = path.posix.dirname(entryHtml);
  const rootPrefix = entryDir === '.' ? '' : `${entryDir}/`;
  const assets = new Map<string, Buffer>();
  let html = '';
  for (const f of files) {
    if (rootPrefix && !f.path.startsWith(rootPrefix)) continue;
    const rel = rootPrefix ? f.path.slice(rootPrefix.length) : f.path;
    if (!rel || PRIVATE_FILE_RE.test(rel) || PRIVATE_SOURCE_MAP_RE.test(rel)) continue;
    if (f.path === entryHtml) html = f.data.toString('utf8');
    else assets.set(rel, f.data);
  }
  const existing = new Set(assets.keys());
  const htmlName = path.posix.basename(entryHtml);

  // Local module scripts can't load from file:// -> re-bundle them into one classic script
  const moduleSrcs: string[] = [];
  for (const s of parseHtmlScripts(html)) {
    if ((s.attrs.type || '').toLowerCase() !== 'module' || !s.attrs.src) continue;
    const r = resolveHtmlRef(s.attrs.src, htmlName);
    const resolved = r && existing.has(r) ? r : (() => {
      const viaBase = makeLocalRefResolver(existing)(s.attrs.src);
      const clean = viaBase?.replace(/^\.\//, '').split(/[?#]/)[0];
      return clean && existing.has(decodeURI(clean)) ? decodeURI(clean) : null;
    })();
    if (resolved) moduleSrcs.push(resolved);
  }

  if (moduleSrcs.length > 0) {
    progress('bundle', 'Converting module scripts for Android WebView');
    const workDir = await writeWorkDir(
      Array.from(assets.entries()).map(([p, data]) => ({ path: p, data })),
      'packapk-static-',
    );
    try {
      const entry = path.join(workDir, '__packapk_entry__.js');
      await fs.promises.writeFile(entry, moduleSrcs.map((m) => `import ${JSON.stringify('./' + m)};`).join('\n'));
      const metaUrlPlugin: esbuild.Plugin = {
        name: 'packapk-dist-meta-url',
        setup(build) {
          build.onLoad({ filter: /\.m?js$/ }, async (args) => {
            const code = await fs.promises.readFile(args.path, 'utf8');
            if (!code.includes('import.meta')) return undefined;
            const rel = path.relative(workDir, args.path).replace(/\\/g, '/');
            return {
              contents: code
                .replace(/\bimport\.meta\.url\b/g, `new URL(${JSON.stringify('./' + rel)}, document.baseURI).href`)
                .replace(/\bimport\.meta\.env\b/g, '({})'),
              loader: 'js',
            };
          });
        },
      };
      const build = (format: 'iife' | 'esm') =>
        esbuild.build({
          entryPoints: [entry],
          bundle: true,
          format,
          platform: 'browser',
          target: format === 'esm' ? 'esnext' : BUILD_TARGET,
          minify: true,
          write: false,
          metafile: true,
          logLevel: 'silent',
          external: ['*.css'],
          loader: Object.fromEntries(ASSET_EXTS.map((e) => [`.${e}`, 'file' as esbuild.Loader])),
          outdir: path.join(workDir, '__packapk_out__'),
          plugins: [
            metaUrlPlugin,
            {
              name: 'packapk-dist-root',
              setup(b) {
                b.onResolve({ filter: /^\/[^/]/ }, (args) => {
                  if (fs.existsSync(args.path) && args.path.startsWith(workDir)) return undefined;
                  const r = makeLocalRefResolver(existing)(args.path);
                  const clean = r?.replace(/^\.\//, '').split(/[?#]/)[0];
                  if (clean && existing.has(decodeURI(clean))) return { path: path.join(workDir, decodeURI(clean)) };
                  return undefined;
                });
                b.onResolve({ filter: /^(https?:)?\/\// }, (args) => ({ path: args.path, external: true }));
              },
            },
          ],
        });
      let result: esbuild.BuildResult<{ write: false; metafile: true }>;
      let format: 'iife' | 'esm' = 'iife';
      try {
        result = await build('iife');
      } catch (err) {
        if (!isTlaError(err)) throw esbuildFailureToBuildError(err, workDir);
        format = 'esm';
        result = await build('esm').catch((e) => {
          throw esbuildFailureToBuildError(e, workDir);
        });
      }
      const js = result.outputFiles.find((o) => o.path.endsWith('.js'))?.text ?? '';
      // Drop JS files that are now inlined
      for (const input of Object.keys(result.metafile.inputs)) {
        const rel = path.relative(workDir, path.resolve(process.cwd(), input)).replace(/\\/g, '/');
        if (/\.m?js$/.test(rel) && existing.has(rel)) assets.delete(rel);
      }
      html = html.replace(/<script\b[^>]*type=["']?module["']?[^>]*\bsrc=[^>]*>\s*<\/script\s*>/gi, (tag) => {
        const src = tag.match(/\bsrc=["']?([^"'\s>]+)/i)?.[1] ?? '';
        return /^(https?:)?\/\//i.test(src) ? tag : '';
      });
      html = html.replace(/<script\b[^>]*\bsrc=[^>]*type=["']?module["']?[^>]*>\s*<\/script\s*>/gi, (tag) => {
        const src = tag.match(/\bsrc=["']?([^"'\s>]+)/i)?.[1] ?? '';
        return /^(https?:)?\/\//i.test(src) ? tag : '';
      });
      html = html.replace(/<link\b[^>]*rel=["']?modulepreload["']?[^>]*>/gi, '');
      const scriptTag = format === 'esm'
        ? `<script type="module">\n${escapeInlineScript(rewriteRootRefsInJs(js, existing))}\n</script>`
        : `<script>\n${escapeInlineScript(rewriteRootRefsInJs(js, existing))}\n</script>`;
      html = injectBeforeBodyEnd(html, scriptTag);
    } finally {
      fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Root-relative URLs inside CSS files (Vite base "/")
  for (const [rel, data] of assets) {
    if (rel.endsWith('.css')) {
      const text = data.toString('utf8');
      const rewritten = rewriteCssLocalRefs(text, existing);
      if (rewritten !== text) {
        // url() in a CSS file is relative to that file: compute a path from the css file's folder
        const depth = rel.split('/').length - 1;
        const prefix = depth > 0 ? '../'.repeat(depth) : './';
        assets.set(rel, Buffer.from(rewritten.replace(/url\((["']?)\.\//g, `url($1${prefix}`), 'utf8'));
      }
    }
  }

  html = rewriteHtmlLocalRefs(html, existing);
  html = stripCrossorigin(html);
  html = ensureMobileMeta(html, appName, themeColor);

  const out: BundledAsset[] = [{ zipPath: 'index.html', data: Buffer.from(html, 'utf8') }];
  for (const [zipPath, data] of assets) {
    if (zipPath === 'index.html') continue;
    out.push({ zipPath, data });
  }
  return { assets: out, previewHtml: html, bundleWarnings: warnings };
}

// ---------------- public entry point ----------------

export async function bundleProjectForAndroid(
  files: VirtualFile[],
  inspection: ProjectInspection,
  appName: string,
  themeColor: string,
  onProgress?: ProgressFn,
): Promise<BundleResult> {
  const warnings: string[] = [...inspection.warnings];
  const progress: ProgressFn = onProgress ?? (() => {});

  type Attempt = { label: string; run: () => Promise<BundleResult> };
  const source: Attempt | null =
    inspection.sourceEntry || inspection.mode === 'bundle-source' || inspection.mode === 'single-script'
      ? {
          label: 'source code',
          run: () => bundleSource({ files, inspection, appName, themeColor, warnings, progress }),
        }
      : null;
  const staticEntry =
    inspection.mode === 'prebuilt' || inspection.mode === 'single-html'
      ? inspection.entryFile
      : inspection.prebuiltDir
        ? `${inspection.prebuiltDir}/index.html`
        : '';
  const statik: Attempt | null = staticEntry
    ? {
        label: staticEntry.includes('/') ? `${path.posix.dirname(staticEntry)}/ build` : 'HTML files',
        run: () => bundleStatic(files, staticEntry, appName, themeColor, warnings, progress),
      }
    : null;

  const attempts = (inspection.mode === 'prebuilt' || inspection.mode === 'single-html' ? [statik, source] : [source, statik]).filter(
    (a): a is Attempt => Boolean(a),
  );
  if (attempts.length === 0) {
    throw new BuildError('inspect', 'NO_ENTRY', 'Nothing to build: no HTML page or entry script was found.');
  }

  let firstError: BuildError | null = null;
  for (let i = 0; i < attempts.length; i++) {
    try {
      const result = await attempts[i].run();
      if (firstError) {
        addWarn(warnings, `Building from ${attempts[0].label} failed (${firstError.message}); used your ${attempts[i].label} instead.`);
      }
      return result;
    } catch (err) {
      const be = toBuildError(err, 'bundle');
      if (!firstError) firstError = be;
      if (i === attempts.length - 1) throw firstError;
    }
  }
  throw firstError ?? new BuildError('bundle', 'INTERNAL', 'Bundling failed.');
}

/** Exposed for tests. */
export const __test = { rewriteRootRefsInJs, ensureMountPoint, looksLikeBareComponent, getMimeType };
