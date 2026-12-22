/**
 * CSS pipeline: Tailwind v4 engine (also for v3 projects and the Tailwind CDN script),
 * tailwind.config theme translation, Sass/Less, and an esbuild plugin that ties it together.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import type * as esbuild from 'esbuild';
import { compile as compileTailwind } from 'tailwindcss';
import { usesTailwindCss } from './project.js';

const require = createRequire(import.meta.url);

/** Tailwind plugins we are willing to load (well-known, widely used npm packages). */
export const ALLOWED_TW_PLUGINS = new Set([
  '@tailwindcss/typography',
  '@tailwindcss/forms',
  '@tailwindcss/aspect-ratio',
  '@tailwindcss/container-queries',
  'tailwindcss-animate',
  'tailwind-scrollbar',
  'tailwind-scrollbar-hide',
  'daisyui',
]);

export function getTailwindPkgDir(): string | null {
  try {
    return path.dirname(require.resolve('tailwindcss/package.json'));
  } catch {
    return null;
  }
}

function requireFrom(nodePaths: string[], id: string): unknown {
  for (const p of nodePaths) {
    try {
      const req = createRequire(path.join(p, '__packapk__.js'));
      return req(id);
    } catch {
      // try next
    }
  }
  return require(id);
}

function resolveFrom(nodePaths: string[], id: string): string | null {
  for (const p of nodePaths) {
    try {
      return createRequire(path.join(p, '__packapk__.js')).resolve(id);
    } catch {
      // try next
    }
  }
  return null;
}

// ---------------- tailwind.config -> @theme ----------------

const SAFE_VALUE = (v: unknown): v is string | number =>
  (typeof v === 'string' && v.length < 300 && !/[;{}]|<\/?style/i.test(v)) || typeof v === 'number';

const kebab = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9-_.]/g, '-').toLowerCase();
const cssKey = (s: string) => kebab(s).replace(/\./g, '_');

function flattenColors(obj: Record<string, unknown>, prefix: string, out: string[]) {
  for (const [k, v] of Object.entries(obj)) {
    const name = k === 'DEFAULT' ? prefix : prefix ? `${prefix}-${cssKey(k)}` : cssKey(k);
    if (v && typeof v === 'object' && !Array.isArray(v)) flattenColors(v as Record<string, unknown>, name, out);
    else if (SAFE_VALUE(v) && name) out.push(`  --color-${name}: ${v};`);
  }
}

function fontValue(v: unknown): string | null {
  const list = Array.isArray(v) ? (Array.isArray(v[0]) ? v[0] : v) : [v];
  const parts = (list as unknown[])
    .filter((x): x is string => typeof x === 'string' && SAFE_VALUE(x))
    .map((x) => (/\s/.test(x) && !/^["']/.test(x) && !/[(),]/.test(x) ? `"${x}"` : x));
  return parts.length ? parts.join(', ') : null;
}

export interface TailwindThemeResult {
  css: string;
  darkClass: boolean;
  plugins: string[];
}

/** Translate a (statically parsed) Tailwind v3 config object into v4 CSS. */
export function tailwindConfigToCss(cfg: Record<string, unknown> | null): TailwindThemeResult {
  if (!cfg) return { css: '', darkClass: false, plugins: [] };
  const theme = (cfg.theme ?? {}) as Record<string, unknown>;
  const ext = (theme.extend ?? {}) as Record<string, unknown>;
  const pick = (key: string) => ({
    ...((theme[key] as Record<string, unknown>) ?? {}),
    ...((ext[key] as Record<string, unknown>) ?? {}),
  });
  const lines: string[] = [];

  const colors = pick('colors');
  flattenColors(colors, '', lines);

  for (const [k, v] of Object.entries(pick('fontFamily'))) {
    const fv = fontValue(v);
    if (fv) lines.push(`  --font-${cssKey(k)}: ${fv};`);
  }
  const simple: Array<[string, string]> = [
    ['borderRadius', 'radius'],
    ['boxShadow', 'shadow'],
    ['spacing', 'spacing'],
    ['screens', 'breakpoint'],
    ['animation', 'animate'],
    ['blur', 'blur'],
    ['letterSpacing', 'tracking'],
    ['lineHeight', 'leading'],
    ['maxWidth', 'container'],
  ];
  for (const [key, ns] of simple) {
    for (const [k, v] of Object.entries(pick(key))) {
      if (!SAFE_VALUE(v)) continue;
      lines.push(k === 'DEFAULT' ? `  --${ns}: ${v};` : `  --${ns}-${cssKey(k)}: ${v};`);
    }
  }
  for (const [k, v] of Object.entries(pick('fontSize'))) {
    if (SAFE_VALUE(v)) lines.push(`  --text-${cssKey(k)}: ${v};`);
    else if (Array.isArray(v) && SAFE_VALUE(v[0])) {
      lines.push(`  --text-${cssKey(k)}: ${v[0]};`);
      const lh = typeof v[1] === 'string' ? v[1] : (v[1] as { lineHeight?: unknown } | undefined)?.lineHeight;
      if (SAFE_VALUE(lh)) lines.push(`  --text-${cssKey(k)}--line-height: ${lh};`);
    }
  }

  const keyframes: string[] = [];
  for (const [name, frames] of Object.entries(pick('keyframes'))) {
    if (!frames || typeof frames !== 'object') continue;
    const body: string[] = [];
    for (const [sel, props] of Object.entries(frames as Record<string, unknown>)) {
      if (!props || typeof props !== 'object' || /[{};]/.test(sel)) continue;
      const decls = Object.entries(props as Record<string, unknown>)
        .filter(([, pv]) => SAFE_VALUE(pv))
        .map(([pk, pv]) => `${kebab(pk)}: ${pv};`)
        .join(' ');
      body.push(`    ${sel} { ${decls} }`);
    }
    if (body.length) keyframes.push(`  @keyframes ${cssKey(name)} {\n${body.join('\n')}\n  }`);
  }

  const dm = cfg.darkMode;
  const darkClass =
    dm === 'class' || dm === 'selector' || (Array.isArray(dm) && (dm[0] === 'class' || dm[0] === 'selector'));

  const plugins: string[] = [];
  // plugins: [require('@tailwindcss/typography')] can't be parsed as literals; caller scans the raw text.

  let css = '';
  if (lines.length || keyframes.length) css += `@theme {\n${lines.join('\n')}\n${keyframes.join('\n')}\n}\n`;
  if (darkClass) css += '@custom-variant dark (&:where(.dark, .dark *));\n';
  return { css, darkClass, plugins };
}

/** Find allowed tailwind plugin package names referenced from config text. */
export function tailwindPluginsInText(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/(?:require\(|import\s+[\w{}\s,*]+\s+from\s+|@plugin\s+)\s*["']([^"']+)["']/g)) {
    if (ALLOWED_TW_PLUGINS.has(m[1])) found.add(m[1]);
  }
  return Array.from(found);
}

// Tailwind v3 -> v4 visual compatibility (from the official upgrade guide)
const V3_COMPAT = `@layer base {
  *, ::after, ::before, ::backdrop, ::file-selector-button { border-color: var(--color-gray-200, currentcolor); }
  input::placeholder, textarea::placeholder { color: var(--color-gray-400); }
  button:not(:disabled), [role="button"]:not(:disabled) { cursor: pointer; }
}
`;

// ---------------- candidate scanning ----------------

function regexCandidates(workDir: string): string[] {
  const candidates = new Set<string>();
  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') || entry.name === '__packapk_out__') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx|jsx|ts|js|mjs|cjs|html|htm|vue|svelte|md|mdx)$/i.test(entry.name)) {
        let text: string;
        try {
          const st = fs.statSync(full);
          if (st.size > 3_000_000) continue;
          text = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        for (const raw of text.split(/[\s"'`\\;{}]+/)) {
          let tok = raw.replace(/^[(,=]+|[),:]+$/g, '');
          if (tok.length < 1 || tok.length > 120) continue;
          if (!/^[!@a-zA-Z0-9\-:/\[\]#().%_+*&>~=,.'"]+$/.test(tok)) continue;
          candidates.add(tok);
          // also strip a trailing `.` / `,` that is commonly glued to a class name in text
          tok = tok.replace(/[.,]+$/, '');
          if (tok) candidates.add(tok);
        }
      }
    }
  };
  walk(workDir);
  return Array.from(candidates);
}

function oxideCandidates(workDir: string): string[] | null {
  try {
    const oxide = requireFrom([], '@tailwindcss/oxide') as {
      Scanner: new (opts: { sources: Array<{ base: string; pattern: string; negated: boolean }> }) => { scan(): string[] };
    };
    const scanner = new oxide.Scanner({ sources: [{ base: workDir, pattern: '**/*', negated: false }] });
    const list = scanner.scan();
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

// ---------------- compile ----------------

export interface CssContext {
  workDir: string;
  nodePaths: string[];
  warnings: string[];
  /** Extra CSS injected right after `@import "tailwindcss"` (theme from tailwind.config / CDN config). */
  themeCss: string;
  /** Project uses Tailwind v3 conventions. */
  v3: boolean;
  /** Allowed plugins to add with @plugin. */
  plugins: string[];
}

function addWarning(ctx: CssContext, msg: string) {
  if (!ctx.warnings.includes(msg)) ctx.warnings.push(msg);
}

/** Move @charset/@import url(...) to the very top so browsers don't ignore them. */
export function hoistCssImports(css: string): string {
  const hoisted: string[] = [];
  const body = css.replace(/@charset\s+["'][^"']*["'];?|@import\s+(?:url\([^)]*\)|["'][^"']*["'])[^;]*;/gi, (m) => {
    if (/^@charset/i.test(m)) return '';
    hoisted.push(m);
    return '';
  });
  if (hoisted.length === 0) return css;
  return Array.from(new Set(hoisted)).join('\n') + '\n' + body;
}

export async function compileTailwindCss(
  cssText: string,
  filePath: string,
  ctx: CssContext,
  getCandidates: () => string[],
  resolveImport: (id: string, base: string) => Promise<string | null>,
): Promise<string> {
  const twDir = getTailwindPkgDir();
  if (!twDir) {
    addWarning(ctx, 'Tailwind engine unavailable on the server; Tailwind classes were not generated.');
    return cssText.replace(/@import\s+["']tailwindcss["'];?|@tailwind\s+\w+;?|@plugin[^;]+;|@config[^;]+;/g, '');
  }

  let input = cssText;
  // v3 directives -> v4 import
  if (/@tailwind\s+(base|components|utilities)\s*;?/.test(input)) {
    input = input.replace(/@tailwind\s+(base|components|utilities|variants|screens)\s*;?/g, '');
    if (!/@import\s+(url\()?["']tailwindcss["']/.test(input)) input = `@import "tailwindcss";\n${input}`;
  }
  input = input.replace(/@config\s+["'][^"']*["']\s*;?/g, '');
  // Drop plugins we won't load
  input = input.replace(/@plugin\s+["']([^"']+)["']\s*(\{[^}]*\})?\s*;?/g, (m, id: string) => {
    if (id.startsWith('.') || !ALLOWED_TW_PLUGINS.has(id)) {
      addWarning(ctx, `Tailwind plugin "${id}" was skipped (not on PackAPK's allow list).`);
      return '';
    }
    return m;
  });
  const extra = [
    ...ctx.plugins.filter((p) => !input.includes(p)).map((p) => `@plugin "${p}";`),
    ctx.themeCss,
    ctx.v3 ? V3_COMPAT : '',
  ].join('\n');
  if (extra.trim()) {
    const importRe = /@import\s+(?:url\()?["']tailwindcss["']\)?[^;]*;/;
    input = importRe.test(input) ? input.replace(importRe, (m) => `${m}\n${extra}\n`) : `${input}\n${extra}`;
  }

  try {
    const remoteImports: string[] = [];
    const compiler = await compileTailwind(input, {
      base: path.dirname(filePath),
      loadStylesheet: async (id: string, base: string) => {
        if (id === 'tailwindcss' || id === 'tailwindcss/index.css') {
          const p = path.join(twDir, 'index.css');
          return { base: twDir, path: p, content: fs.readFileSync(p, 'utf8') };
        }
        if (id.startsWith('tailwindcss/')) {
          let rel = id.slice('tailwindcss/'.length);
          if (!rel.endsWith('.css')) rel += '.css';
          const p = path.resolve(twDir, rel);
          if (p.startsWith(twDir + path.sep) && fs.existsSync(p)) {
            return { base: path.dirname(p), path: p, content: fs.readFileSync(p, 'utf8') };
          }
        }
        if (/^(https?:)?\/\//.test(id)) {
          remoteImports.push(`@import url("${id.replace(/"/g, '%22')}");`);
          return { base, path: id, content: '' };
        }
        let resolved: string | null = null;
        if (id.startsWith('.') || id.startsWith('/')) {
          const local = id.startsWith('/') ? path.join(ctx.workDir, id) : path.resolve(base, id);
          resolved = fs.existsSync(local) ? local : null;
        }
        if (!resolved) resolved = await resolveImport(id, base);
        if (resolved && fs.existsSync(resolved)) {
          return { base: path.dirname(resolved), path: resolved, content: fs.readFileSync(resolved, 'utf8') };
        }
        addWarning(ctx, `CSS import "${id}" could not be found and was skipped.`);
        return { base, path: path.join(base, '__missing__.css'), content: '' };
      },
      loadModule: async (id: string, base: string, resourceHint: 'plugin' | 'config') => {
        if (resourceHint === 'plugin' && ALLOWED_TW_PLUGINS.has(id)) {
          const resolved = resolveFrom(ctx.nodePaths, id);
          if (resolved) {
            const mod = (await import(pathToFileURL(resolved).href)) as { default?: unknown };
            return { base: path.dirname(resolved), path: resolved, module: mod.default ?? mod };
          }
          addWarning(ctx, `Tailwind plugin "${id}" is not installed; skipped.`);
        }
        // Never execute project config files or unknown plugins
        return { base, path: id, module: () => {} };
      },
    } as Parameters<typeof compileTailwind>[1]);
    return hoistCssImports(remoteImports.join('\n') + '\n' + compiler.build(getCandidates()));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    addWarning(ctx, `Tailwind CSS could not be fully generated: ${msg.slice(0, 160)}`);
    return cssText.replace(/@import\s+["']tailwindcss["'];?|@tailwind\s+\w+;?|@plugin[^;]+;|@config[^;]+;|@custom-variant[^;]+;/g, '');
  }
}

async function compileSass(file: string, ctx: CssContext): Promise<string> {
  let sass: { compileString: (src: string, opts: Record<string, unknown>) => { css: string } };
  try {
    sass = requireFrom(ctx.nodePaths, 'sass') as typeof sass;
  } catch {
    throw new Error('Sass files need the "sass" package. Add "sass" to your package.json devDependencies.');
  }
  const src = fs.readFileSync(file, 'utf8').replace(/(["'])~(?=[@\w])/g, '$1');
  return sass.compileString(src, {
    url: pathToFileURL(file),
    syntax: file.endsWith('.sass') ? 'indented' : 'scss',
    loadPaths: [path.dirname(file), ctx.workDir, path.join(ctx.workDir, 'src'), ...ctx.nodePaths],
    style: 'expanded',
    silenceDeprecations: ['import', 'global-builtin', 'legacy-js-api'],
    quietDeps: true,
  } as Record<string, unknown>).css;
}

async function compileLess(file: string, ctx: CssContext): Promise<string> {
  let less: { render: (src: string, opts: Record<string, unknown>) => Promise<{ css: string }> };
  try {
    less = requireFrom(ctx.nodePaths, 'less') as typeof less;
  } catch {
    throw new Error('Less files need the "less" package. Add "less" to your package.json devDependencies.');
  }
  const src = fs.readFileSync(file, 'utf8').replace(/(["'])~(?=[@\w])/g, '$1');
  const out = await less.render(src, {
    filename: file,
    paths: [path.dirname(file), ctx.workDir, ...ctx.nodePaths],
    javascriptEnabled: false,
  });
  return out.css;
}

/** esbuild plugin: compiles Tailwind / Sass / Less and lets esbuild bundle the result (url(), @import, modules). */
export function cssPlugin(ctx: CssContext): esbuild.Plugin {
  let candidates: string[] | null = null;
  const getCandidates = () => {
    if (!candidates) candidates = oxideCandidates(ctx.workDir) ?? regexCandidates(ctx.workDir);
    return candidates;
  };

  return {
    name: 'packapk-css',
    setup(build) {
      const resolveImport = async (id: string, base: string) => {
        const r = await build.resolve(id, { kind: 'import-rule', resolveDir: base, pluginData: { packapkInner: true } });
        return r.errors.length === 0 && r.path ? r.path : null;
      };

      build.onLoad({ filter: /\.(css|scss|sass|less)$/ }, async (args) => {
        if (args.namespace !== 'file') return undefined;
        const isModule = /\.module\.(css|scss|sass|less)$/.test(args.path);
        const loader: esbuild.Loader = isModule ? 'local-css' : 'css';
        const inProject = args.path.startsWith(ctx.workDir + path.sep) && !args.path.includes(`${path.sep}node_modules${path.sep}`);
        let text: string;
        try {
          if (/\.(scss|sass)$/.test(args.path)) text = await compileSass(args.path, ctx);
          else if (args.path.endsWith('.less')) text = await compileLess(args.path, ctx);
          else text = await fs.promises.readFile(args.path, 'utf8');
        } catch (err) {
          return {
            errors: [{ text: err instanceof Error ? err.message : String(err) }],
          };
        }
        if (inProject && usesTailwindCss(text)) {
          text = await compileTailwindCss(text, args.path, ctx, getCandidates, resolveImport);
        } else if (inProject && /@apply\b/.test(text) && getTailwindPkgDir()) {
          // @apply without importing tailwind: compile with reference-only theme
          text = await compileTailwindCss(`@reference "tailwindcss";\n${ctx.themeCss}\n${text}`, args.path, ctx, getCandidates, resolveImport);
        }
        return { contents: text, loader, resolveDir: path.dirname(args.path) };
      });
    },
  };
}
