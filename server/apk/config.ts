/**
 * Static (never executed) readers for project configuration:
 * tsconfig/jsconfig paths, vite.config aliases & defines, .env files, and a safe
 * JS object-literal parser used for tailwind.config.
 */

import path from 'node:path';
import type { VirtualFile } from './project.js';

// ---------------- JSONC ----------------

export function stripJsonComments(text: string): string {
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inStr) {
      out += ch;
      if (ch === '\\') {
        out += next ?? '';
        i += 2;
        continue;
      }
      if (ch === '"') inStr = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i++;
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

export function parseJsonc<T = unknown>(text: string): T | null {
  try {
    return JSON.parse(stripJsonComments(text.replace(/^\uFEFF/, ''))) as T;
  } catch {
    return null;
  }
}

// ---------------- tsconfig ----------------

interface CompilerOptions {
  baseUrl?: string;
  paths?: Record<string, string[]>;
  jsx?: string;
  jsxImportSource?: string;
  experimentalDecorators?: boolean;
  useDefineForClassFields?: boolean;
}

interface TsconfigShape {
  extends?: string | string[];
  compilerOptions?: CompilerOptions;
  references?: Array<{ path: string }>;
}

export interface ResolvedTsconfig {
  /** Absolute-to-workDir options ready to be written as a standalone tsconfig. */
  compilerOptions: CompilerOptions;
  source: string; // which file(s) the options came from
}

/**
 * Merge tsconfig options the way TypeScript would (extends chain, plus Vite's
 * `references` split into tsconfig.app.json). Paths are rebased to an absolute baseUrl.
 */
export function resolveTsconfig(files: VirtualFile[], workDir: string): ResolvedTsconfig | null {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const load = (rel: string): TsconfigShape | null => {
    const f = byPath.get(rel);
    return f ? parseJsonc<TsconfigShape>(f.data.toString('utf8')) : null;
  };

  const merged: CompilerOptions = {};
  const sources: string[] = [];

  const apply = (rel: string, depth: number) => {
    if (depth > 6) return;
    const cfg = load(rel);
    if (!cfg) return;
    const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel);
    const exts = Array.isArray(cfg.extends) ? cfg.extends : cfg.extends ? [cfg.extends] : [];
    for (const ext of exts) {
      if (!ext.startsWith('.')) continue; // package-based extends (e.g. @tsconfig/vite-react) carry no paths
      let target = path.posix.normalize(path.posix.join(dir, ext));
      if (!target.endsWith('.json')) target += '.json';
      apply(target, depth + 1);
    }
    const co = cfg.compilerOptions ?? {};
    const absDir = path.join(workDir, dir);
    if (co.baseUrl !== undefined) merged.baseUrl = path.resolve(absDir, co.baseUrl);
    if (co.paths) {
      // Paths are relative to baseUrl, or to the declaring file when there is no baseUrl
      const base = co.baseUrl !== undefined ? path.resolve(absDir, co.baseUrl) : merged.baseUrl ?? absDir;
      const rebased: Record<string, string[]> = {};
      for (const [k, targets] of Object.entries(co.paths)) {
        if (Array.isArray(targets)) rebased[k] = targets.map((t) => path.resolve(base, t).replace(/\\/g, '/'));
      }
      merged.paths = { ...(merged.paths ?? {}), ...rebased };
    }
    for (const key of ['jsx', 'jsxImportSource', 'experimentalDecorators', 'useDefineForClassFields'] as const) {
      if (co[key] !== undefined) (merged as Record<string, unknown>)[key] = co[key];
    }
    sources.push(rel);
  };

  const rootName = byPath.has('tsconfig.json') ? 'tsconfig.json' : byPath.has('jsconfig.json') ? 'jsconfig.json' : '';
  if (!rootName && !byPath.has('tsconfig.app.json')) return null;
  if (rootName) {
    apply(rootName, 0);
    const root = load(rootName);
    for (const ref of root?.references ?? []) {
      let target = path.posix.normalize(ref.path.replace(/^\.\//, ''));
      if (!target.endsWith('.json')) target = path.posix.join(target, 'tsconfig.json');
      // Only the app/web references matter for browser code
      if (/node|vitest|test|server/i.test(target)) continue;
      apply(target, 1);
    }
  } else {
    apply('tsconfig.app.json', 0);
  }

  if (merged.paths && merged.baseUrl === undefined) merged.baseUrl = workDir;
  return { compilerOptions: merged, source: sources.join(', ') };
}

// ---------------- vite.config ----------------

/** Extract `resolve.alias` entries from vite.config without executing it. */
export function extractViteAliases(configText: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!configText) return out;
  const text = configText.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const aliasIdx = text.search(/\balias\s*:/);
  if (aliasIdx === -1) return out;
  const region = text.slice(aliasIdx, aliasIdx + 4000);

  const lastStringArg = (expr: string): string | null => {
    const strs = Array.from(expr.matchAll(/(['"`])([^'"`]*)\1/g)).map((m) => m[2]);
    const filtered = strs.filter((s) => s !== '' && !/^(node:)?(path|url)$/.test(s));
    if (filtered.length === 0) return /__dirname|process\.cwd\(\)|import\.meta\.(dirname|url)/.test(expr) ? '.' : null;
    // path.resolve(__dirname, 'src', 'components') -> src/components
    return filtered.join('/');
  };

  const clean = (dir: string) => {
    const d = dir.replace(/^\.?\/+/, '').replace(/\/+$/, '');
    return d === '' || d === '.' ? '.' : path.posix.normalize(d);
  };

  // Array form: { find: '@', replacement: path.resolve(__dirname, 'src') }
  for (const m of region.matchAll(/find\s*:\s*(['"`])([^'"`]+)\1\s*,\s*replacement\s*:\s*([^}]+)}/g)) {
    const target = lastStringArg(m[3]);
    if (target !== null) out[m[2]] = clean(target);
  }
  // Object form: '@': path.resolve(__dirname, './src')  |  '@components': '/src/components'
  const objStart = region.indexOf('{');
  if (objStart !== -1) {
    let depth = 0;
    let end = objStart;
    for (let i = objStart; i < region.length; i++) {
      if (region[i] === '{') depth++;
      else if (region[i] === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = region.slice(objStart + 1, end);
    for (const entry of splitTopLevel(body)) {
      const m = entry.match(/^\s*(?:(['"`])([^'"`]+)\1|([A-Za-z_$@~][\w$@~-]*))\s*:\s*([\s\S]+)$/);
      if (!m) continue;
      const key = m[2] ?? m[3];
      if (!key || key === 'find' || key === 'replacement') continue;
      const target = lastStringArg(m[4]);
      if (target !== null) out[key] = clean(target);
    }
  }
  return out;
}

/** Split a JS object/array body on commas that are not nested in brackets or strings. */
export function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  let quote = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      cur += c;
      if (c === '\\') {
        cur += body[++i] ?? '';
      } else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

/**
 * Extract `define: { 'process.env.X': JSON.stringify(env.Y) }` style entries.
 * Returns esbuild define map. Values from env are looked up by name; literal strings are kept.
 */
export function extractViteDefines(configText: string, env: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  if (!configText) return out;
  const idx = configText.search(/\bdefine\s*:\s*\{/);
  if (idx === -1) return out;
  const region = configText.slice(idx, idx + 4000);
  const start = region.indexOf('{');
  let depth = 0;
  let end = start;
  for (let i = start; i < region.length; i++) {
    if (region[i] === '{') depth++;
    else if (region[i] === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = region.slice(start + 1, end);
  for (const m of body.matchAll(/(['"`])([\w$.]+)\1\s*:\s*([^,\n]+)/g)) {
    const key = m[2];
    const expr = m[3].trim();
    const envRef = expr.match(/env\.([A-Z_][A-Z0-9_]*)|env\[['"]([A-Z_][A-Z0-9_]*)['"]\]|process\.env\.([A-Z_][A-Z0-9_]*)/);
    if (envRef) {
      const name = envRef[1] ?? envRef[2] ?? envRef[3];
      out[key] = JSON.stringify(env[name] ?? '');
      continue;
    }
    const lit = expr.match(/^JSON\.stringify\(\s*(['"`])([^'"`]*)\1\s*\)$/) ?? expr.match(/^(['"`])([^'"`]*)\1$/);
    if (lit) out[key] = JSON.stringify(lit[2]);
    else if (/^(true|false|null|\d+(\.\d+)?)$/.test(expr)) out[key] = expr;
  }
  return out;
}

// ---------------- .env ----------------

export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
      if (m[2].trim().startsWith('"')) val = val.replace(/\\n/g, '\n');
    } else {
      val = val.replace(/\s+#.*$/, '');
    }
    out[m[1]] = val;
  }
  return out;
}

/** Load env files with Vite's precedence for production mode. */
export function loadEnvFiles(files: VirtualFile[]): Record<string, string> {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const env: Record<string, string> = {};
  for (const name of ['.env', '.env.local', '.env.production', '.env.production.local']) {
    const f = byPath.get(name);
    if (f) Object.assign(env, parseDotenv(f.data.toString('utf8')));
  }
  return env;
}

// ---------------- Safe JS literal parser ----------------

const SKIP = Symbol('skip');

/** Parse a JS object/array literal without executing anything. Unknown expressions become undefined. */
export function parseJsLiteral(src: string, startIdx = 0): unknown {
  let i = startIdx;
  const s = src;

  const ws = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === '/' && s[i + 1] === '/') {
        while (i < s.length && s[i] !== '\n') i++;
      } else if (s[i] === '/' && s[i + 1] === '*') {
        i += 2;
        while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++;
        i += 2;
      } else return;
    }
  };

  const str = (): string => {
    const q = s[i++];
    let out = '';
    while (i < s.length && s[i] !== q) {
      if (s[i] === '\\') {
        const n = s[i + 1];
        out += n === 'n' ? '\n' : n === 't' ? '\t' : n;
        i += 2;
      } else {
        if (q === '`' && s[i] === '$' && s[i + 1] === '{') throw new Error('template');
        out += s[i++];
      }
    }
    i++;
    return out;
  };

  /** Skip an arbitrary expression until `,` or a closing bracket at depth 0. */
  const skipExpr = () => {
    let depth = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === '"' || c === "'" || c === '`') {
        try {
          str();
        } catch {
          // template with ${} – skip to closing backtick
          while (i < s.length && s[i] !== '`') i++;
          i++;
        }
        continue;
      }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) return;
        depth--;
      } else if (c === ',' && depth === 0) return;
      i++;
    }
  };

  const value = (): unknown => {
    ws();
    const c = s[i];
    if (c === '{') return obj();
    if (c === '[') return arr();
    if (c === '"' || c === "'" || c === '`') {
      const start = i;
      try {
        const v = str();
        ws();
        // String concatenation or method call -> unknown
        if (s[i] === '+' || s[i] === '.') {
          i = start;
          skipExpr();
          return SKIP;
        }
        return v;
      } catch {
        i = start;
        skipExpr();
        return SKIP;
      }
    }
    const num = s.slice(i).match(/^-?\d+(\.\d+)?(e[+-]?\d+)?/i);
    if (num) {
      i += num[0].length;
      ws();
      if (/[\w.+\-*/(]/.test(s[i] ?? '') && s[i] !== ',') {
        skipExpr();
        return SKIP;
      }
      return Number(num[0]);
    }
    const kw = s.slice(i).match(/^(true|false|null)\b/);
    if (kw) {
      i += kw[0].length;
      ws();
      if (s[i] && s[i] !== ',' && s[i] !== '}' && s[i] !== ']') {
        skipExpr();
        return SKIP;
      }
      return kw[1] === 'true' ? true : kw[1] === 'false' ? false : null;
    }
    skipExpr();
    return SKIP;
  };

  const obj = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    i++; // {
    for (;;) {
      ws();
      if (s[i] === '}') {
        i++;
        return out;
      }
      if (i >= s.length) return out;
      if (s.startsWith('...', i)) {
        i += 3;
        skipExpr();
      } else {
        let key: string | null = null;
        if (s[i] === '"' || s[i] === "'") key = str();
        else if (s[i] === '[') {
          skipExpr();
        } else {
          const m = s.slice(i).match(/^[A-Za-z_$][\w$-]*|^\d+/);
          if (m) {
            key = m[0];
            i += m[0].length;
          } else {
            i++;
            continue;
          }
        }
        ws();
        if (s[i] === ':') {
          i++;
          const v = value();
          if (key !== null && v !== SKIP) out[key] = v;
        } else if (s[i] === '(') {
          // method shorthand: skip params + body
          skipExpr();
        }
        // shorthand property `{ colors }` -> unknown, skip
      }
      ws();
      if (s[i] === ',') i++;
      else if (s[i] !== '}') skipExpr();
      if (s[i] === ',') i++;
    }
  };

  const arr = (): unknown[] => {
    const out: unknown[] = [];
    i++;
    for (;;) {
      ws();
      if (s[i] === ']') {
        i++;
        return out;
      }
      if (i >= s.length) return out;
      const v = value();
      if (v !== SKIP) out.push(v);
      ws();
      if (s[i] === ',') i++;
      else if (s[i] !== ']') {
        skipExpr();
        if (s[i] === ',') i++;
      }
    }
  };

  try {
    const v = value();
    return v === SKIP ? undefined : v;
  } catch {
    return undefined;
  }
}

/** Find and parse the exported config object in a JS/TS config file (tailwind.config.js etc.). */
export function parseConfigObject(text: string): Record<string, unknown> | null {
  const patterns = [
    /module\.exports\s*=\s*/,
    /export\s+default\s+(?:defineConfig\s*\(|\(\s*)?/,
    /tailwind\.config\s*=\s*/,
    /(?:const|let|var)\s+\w+(?:\s*:\s*[\w.<>]+)?\s*=\s*/,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    let idx = m.index + m[0].length;
    while (idx < text.length && /\s/.test(text[idx])) idx++;
    if (text[idx] !== '{') {
      // `export default config` -> look for `const config = {`
      const ident = text.slice(idx).match(/^([A-Za-z_$][\w$]*)/);
      if (ident) {
        const decl = new RegExp(`(?:const|let|var)\\s+${ident[1]}(?:\\s*:\\s*[\\w.<>]+)?\\s*=\\s*\\{`).exec(text);
        if (decl) idx = decl.index + decl[0].length - 1;
        else continue;
      } else continue;
    }
    const parsed = parseJsLiteral(text, idx);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  }
  return null;
}
