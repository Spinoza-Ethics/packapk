/**
 * Structured build errors so the UI can show *why* a build stopped
 * (stage, short code, human hint, and file:line details).
 */

import path from 'node:path';
import type * as esbuild from 'esbuild';

export type BuildStage =
  | 'upload'
  | 'inspect'
  | 'dependencies'
  | 'bundle'
  | 'css'
  | 'package'
  | 'sign';

export type BuildErrorCode =
  | 'NO_FILES'
  | 'NO_ENTRY'
  | 'LIMIT'
  | 'BAD_ZIP'
  | 'UNSUPPORTED'
  | 'MISSING_DEPENDENCY'
  | 'NPM_INSTALL'
  | 'SYNTAX'
  | 'BUNDLE'
  | 'TIMEOUT'
  | 'INTERNAL';

export class BuildError extends Error {
  stage: BuildStage;
  code: BuildErrorCode;
  details: string[];
  hint: string;

  constructor(
    stage: BuildStage,
    code: BuildErrorCode,
    message: string,
    opts: { details?: string[]; hint?: string } = {},
  ) {
    super(message);
    this.name = 'BuildError';
    this.stage = stage;
    this.code = code;
    this.details = opts.details ?? [];
    this.hint = opts.hint ?? '';
  }

  toJSON() {
    return {
      error: this.message,
      stage: this.stage,
      code: this.code,
      hint: this.hint,
      details: this.details,
    };
  }
}

export function toBuildError(err: unknown, stage: BuildStage): BuildError {
  if (err instanceof BuildError) return err;
  const message = err instanceof Error ? err.message : String(err);
  return new BuildError(stage, 'INTERNAL', message.slice(0, 600));
}

function relPath(file: string, workDir: string): string {
  const abs = path.resolve(process.cwd(), file).replace(/\\/g, '/');
  const base = workDir.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  if (abs.toLowerCase().startsWith(base.toLowerCase())) return abs.slice(base.length);
  const nm = abs.lastIndexOf('/node_modules/');
  return nm !== -1 ? abs.slice(nm + 1) : file.replace(/\\/g, '/');
}

/** Turn esbuild messages into readable `file:line:col  message` lines with a caret snippet. */
export function formatEsbuildMessages(
  messages: esbuild.Message[] | undefined,
  workDir: string,
  max = 12,
): string[] {
  if (!messages || messages.length === 0) return [];
  const out: string[] = [];
  for (const m of messages.slice(0, max)) {
    const loc = m.location;
    if (loc) {
      const where = `${relPath(loc.file, workDir)}:${loc.line}:${loc.column + 1}`;
      let line = `${where}  ${m.text}`;
      if (loc.lineText) {
        const text = loc.lineText.length > 160 ? loc.lineText.slice(0, 160) + '…' : loc.lineText;
        line += `\n    ${text}\n    ${' '.repeat(Math.min(loc.column, 160))}^`;
      }
      out.push(line);
    } else {
      out.push(m.text);
    }
    for (const note of m.notes ?? []) {
      if (note.text && out.length < max * 2) out.push(`  note: ${note.text}`);
    }
  }
  if (messages.length > max) out.push(`…and ${messages.length - max} more`);
  return out;
}

const UNRESOLVED_RE = /Could not resolve "([^"]+)"/;

export function unresolvedSpecifiers(messages: esbuild.Message[] | undefined): string[] {
  const set = new Set<string>();
  for (const m of messages ?? []) {
    const match = m.text.match(UNRESOLVED_RE);
    if (match) set.add(match[1]);
  }
  return Array.from(set);
}

/** Classify an esbuild failure into a BuildError with a helpful hint. */
export function esbuildFailureToBuildError(err: unknown, workDir: string): BuildError {
  const failure = err as { errors?: esbuild.Message[]; message?: string };
  const errors = failure?.errors ?? [];
  const details = formatEsbuildMessages(errors, workDir);
  if (errors.length === 0) {
    return new BuildError('bundle', 'BUNDLE', `Bundling failed: ${String(failure?.message ?? err).slice(0, 500)}`);
  }

  const unresolved = unresolvedSpecifiers(errors);
  if (unresolved.length > 0) {
    const bare = unresolved.filter((s) => !s.startsWith('.') && !s.startsWith('/'));
    const rel = unresolved.filter((s) => s.startsWith('.') || s.startsWith('/'));
    const parts: string[] = [];
    if (bare.length) parts.push(`packages ${bare.map((s) => `"${s}"`).join(', ')}`);
    if (rel.length) parts.push(`files ${rel.map((s) => `"${s}"`).join(', ')}`);
    return new BuildError('bundle', 'MISSING_DEPENDENCY', `Could not find ${parts.join(' and ')}.`, {
      details,
      hint: bare.length
        ? 'Make sure every package you import is listed in package.json "dependencies" (PackAPK installs them automatically). Check spelling too.'
        : 'A local import points to a file that is not in the upload. Check the path and letter case (Linux servers are case-sensitive), and make sure the file was included.',
    });
  }

  const first = errors[0]?.text ?? '';
  const isSyntax = /Expected|Unexpected|Unterminated|syntax|Syntax|is not allowed|cannot be used/.test(first);
  return new BuildError(
    'bundle',
    isSyntax ? 'SYNTAX' : 'BUNDLE',
    isSyntax ? 'Your code has a syntax error.' : `Bundling failed: ${first.slice(0, 300)}`,
    {
      details,
      hint: isSyntax
        ? 'Open the file and line shown below and fix the code. Running "npm run build" locally usually shows the same error.'
        : 'See the details below. Running "npm run build" locally can help reproduce it.',
    },
  );
}
