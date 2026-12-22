/**
 * Browser-side upload helpers: folder drag & drop, ignoring junk folders,
 * zipping many files into one upload, and reading streamed build progress.
 */

import type { ApiError, BuildResponse, BuildStage } from './types';

const IGNORED_SEGMENTS = new Set([
  'node_modules', '.git', '.svn', '.hg', '__MACOSX', '.idea', '.vscode', '.next', '.nuxt', '.turbo',
  '.cache', '.parcel-cache', '.vercel', '.netlify', '.vite', '.yarn', '.pnpm-store', 'coverage', '__pycache__',
]);
const IGNORED_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

export interface PickedFile {
  file: File;
  path: string; // relative path inside the project
}

export function isIgnoredPath(p: string): boolean {
  const segs = p.replace(/\\/g, '/').split('/').filter(Boolean);
  if (segs.some((s) => IGNORED_SEGMENTS.has(s))) return true;
  return IGNORED_FILES.has(segs[segs.length - 1] ?? '');
}

export function fromFileList(list: FileList | File[]): PickedFile[] {
  return Array.from(list).map((f) => {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
    return { file: f, path: rel && rel.length > 0 ? rel : f.name };
  });
}

type FsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (ok: (f: File) => void, err: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (entries: FsEntry[]) => void, err: (e: unknown) => void) => void };
};

async function walkEntry(entry: FsEntry, out: PickedFile[]): Promise<void> {
  const rel = entry.fullPath.replace(/^\/+/, '');
  if (isIgnoredPath(rel)) return;
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => entry.file!(resolve, reject));
    out.push({ file, path: rel });
  } else if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries returns results in batches; keep reading until empty
    for (;;) {
      const batch = await new Promise<FsEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (batch.length === 0) break;
      for (const child of batch) await walkEntry(child, out);
    }
  }
}

/** Collect files from a drop event, including whole dropped folders. */
export async function collectDroppedFiles(dt: DataTransfer): Promise<PickedFile[]> {
  const items = Array.from(dt.items ?? []);
  const entries = items
    .map((it) => (it.webkitGetAsEntry?.() ?? null) as unknown as FsEntry | null)
    .filter((e): e is FsEntry => e !== null);
  if (entries.length > 0 && entries.some((e) => e.isDirectory)) {
    const out: PickedFile[] = [];
    for (const e of entries) await walkEntry(e, out);
    return out;
  }
  return fromFileList(dt.files);
}

export interface PackedUpload {
  blob: Blob;
  name: string;
  label: string;
  fileCount: number;
}

/** One file goes as-is; several files are zipped in the browser (fast upload, no part limits). */
export async function packUpload(picked: PickedFile[]): Promise<PackedUpload> {
  const usable = picked.filter((p) => !isIgnoredPath(p.path));
  if (usable.length === 0) throw new Error('Only ignored folders (node_modules, .git, ...) were selected.');
  const label = usable[0].path.includes('/') ? usable[0].path.split('/')[0] : usable[0].file.name;
  if (usable.length === 1) {
    return { blob: usable[0].file, name: usable[0].file.name, label, fileCount: 1 };
  }
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const p of usable) {
    zip.file(p.path, p.file, { date: new Date(p.file.lastModified || Date.now()) });
  }
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 5 } });
  return { blob, name: `${label.replace(/[^\w.-]+/g, '_') || 'project'}.zip`, label, fileCount: usable.length };
}

export class ApiRequestError extends Error {
  info: ApiError;
  constructor(info: ApiError) {
    super(info.error || 'Request failed.');
    this.info = info;
  }
}

export async function readJsonResponse<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiRequestError({
      error:
        resp.status === 413
          ? 'The upload is too large for the server.'
          : resp.status >= 500
            ? `The server stopped responding (HTTP ${resp.status}). Try again.`
            : `Unexpected server response (HTTP ${resp.status}).`,
    });
  }
  if (!resp.ok) throw new ApiRequestError((data as ApiError) ?? { error: `HTTP ${resp.status}` });
  return data as T;
}

/** POST /api/build and follow NDJSON progress lines. */
export async function streamBuild(
  form: FormData,
  onProgress: (stage: BuildStage, message: string) => void,
): Promise<BuildResponse> {
  const resp = await fetch('/api/build', {
    method: 'POST',
    body: form,
    headers: { Accept: 'application/x-ndjson' },
  });
  const type = resp.headers.get('content-type') || '';
  if (!type.includes('ndjson') || !resp.body) return readJsonResponse<BuildResponse>(resp);

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let final: BuildResponse | null = null;
  const handle = (line: string) => {
    if (!line.trim()) return;
    let msg: { type: string; stage?: BuildStage; message?: string } & Record<string, unknown>;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type === 'progress' && msg.stage) onProgress(msg.stage, msg.message ?? '');
    else if (msg.type === 'error') throw new ApiRequestError(msg as unknown as ApiError);
    else if (msg.type === 'result') final = msg as unknown as BuildResponse;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      handle(line);
    }
  }
  handle(buffer);
  if (!final) {
    throw new ApiRequestError({
      error: 'The connection to the build server closed before the build finished.',
      hint: 'This is usually a network hiccup or a proxy timeout. Try building again.',
    });
  }
  return final;
}
