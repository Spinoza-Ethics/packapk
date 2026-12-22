import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import {
  extractFilesFromUploads,
  getMimeType,
  inspectProject,
  type ProjectInspection,
  type VirtualFile,
} from './server/apk/bundler.js';
import { buildApkPackage, type BuildResult } from './server/apk/builder.js';
import { BuildError, toBuildError, type BuildStage } from './server/apk/errors.js';

const PORT = Number(process.env.PORT) || 3000;
const BUILD_TIMEOUT_MS = Number(process.env.PACKAPK_BUILD_TIMEOUT_MS) || 8 * 60 * 1000;
const MAX_CONCURRENT_BUILDS = Math.max(1, Number(process.env.PACKAPK_MAX_CONCURRENT_BUILDS) || 2);
const MAX_STORED_BUILDS = 25;
const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Persistent temporary storage for built APKs (metadata + binary artifacts)
const BUILDS_DIR = path.join(os.tmpdir(), 'packapk-builds');
fs.mkdirSync(BUILDS_DIR, { recursive: true });

const INDEX_FILE = path.join(BUILDS_DIR, 'index.json');
type StoredBuildMeta = Omit<BuildResult, 'apkBuffer' | 'sourceZipBuffer' | 'previewHtml' | 'assets'>;

const buildsMap = new Map<string, StoredBuildMeta>();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function loadStoredBuilds() {
  try {
    if (!fs.existsSync(INDEX_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')) as StoredBuildMeta[];
    for (const item of raw) {
      if (UUID_RE.test(item.id) && fs.existsSync(path.join(BUILDS_DIR, `${item.id}.apk`))) {
        buildsMap.set(item.id, item);
      }
    }
  } catch {
    // ignore corrupt index
  }
}

function persistBuildIndex() {
  try {
    const list = Array.from(buildsMap.values()).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const tmp = `${INDEX_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
    fs.renameSync(tmp, INDEX_FILE);
  } catch {
    // ignore disk errors
  }
}

function removeBuildFiles(id: string) {
  for (const suffix of ['.apk', '-source.zip', '-preview.html']) {
    const p = path.resolve(BUILDS_DIR, `${id}${suffix}`);
    if (p.startsWith(BUILDS_DIR + path.sep)) fs.rmSync(p, { force: true });
  }
  const www = path.resolve(BUILDS_DIR, `${id}-www`);
  if (www.startsWith(BUILDS_DIR + path.sep)) fs.rmSync(www, { recursive: true, force: true });
}

loadStoredBuilds();

// Memory uploads bounded: 120 MB per file (a zipped project), up to 5000 parts for raw folder uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 120 * 1024 * 1024,
    files: 5000,
    fieldSize: 4 * 1024 * 1024,
    parts: 5100,
  },
});

// ---------------- upload cache (inspect once, build without re-uploading) ----------------

interface CachedUpload {
  files: VirtualFile[];
  projectRoot: string;
  label: string;
  bytes: number;
  expiresAt: number;
}
const UPLOAD_TTL_MS = 30 * 60 * 1000;
const MAX_CACHED_UPLOAD_BYTES = 400 * 1024 * 1024;
const uploadCache = new Map<string, CachedUpload>();

function pruneUploads() {
  const now = Date.now();
  for (const [id, u] of uploadCache) if (u.expiresAt < now) uploadCache.delete(id);
  let total = Array.from(uploadCache.values()).reduce((a, u) => a + u.bytes, 0);
  for (const [id, u] of uploadCache) {
    if (total <= MAX_CACHED_UPLOAD_BYTES) break;
    uploadCache.delete(id);
    total -= u.bytes;
  }
}
setInterval(pruneUploads, 60_000).unref();

function cacheUpload(files: VirtualFile[], projectRoot: string, label: string): string {
  const id = crypto.randomUUID();
  uploadCache.set(id, {
    files,
    projectRoot,
    label,
    bytes: files.reduce((a, f) => a + f.data.length, 0),
    expiresAt: Date.now() + UPLOAD_TTL_MS,
  });
  pruneUploads();
  return id;
}

// ---------------- build queue ----------------

let runningBuilds = 0;
const buildQueue: Array<() => void> = [];

async function withBuildSlot<T>(onQueued: (position: number) => void, fn: () => Promise<T>): Promise<T> {
  if (runningBuilds >= MAX_CONCURRENT_BUILDS) {
    onQueued(buildQueue.length + 1);
    await new Promise<void>((resolve) => buildQueue.push(resolve));
  }
  runningBuilds++;
  try {
    return await fn();
  } finally {
    runningBuilds--;
    buildQueue.shift()?.();
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new BuildError('bundle', 'TIMEOUT', `The build took longer than ${Math.round(ms / 60000)} minutes and was stopped.`, {
            hint: 'Very large projects or dependency trees can exceed the limit. Try removing unused packages.',
          }),
        ),
      ms,
    );
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function errorPayload(err: unknown, stage: BuildStage) {
  const be = toBuildError(err, stage);
  return be.toJSON();
}

// Built-in lightweight starter templates users can build immediately with one click
const STARTER_TEMPLATES: Record<
  string,
  { name: string; files: Array<{ path: string; content: string }> }
> = {
  counter: {
    name: 'Tap Counter',
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tap Counter</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px; user-select: none; }
    .label { font-size: 14px; letter-spacing: 0.08em; text-transform: uppercase; color: #94a3b8; }
    .count { font-size: 88px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1; }
    .row { display: flex; gap: 12px; }
    button { border: none; border-radius: 14px; padding: 14px 28px; font-size: 16px; font-weight: 600; cursor: pointer; }
    .inc { background: #16a34a; color: #ffffff; }
    .dec { background: #1e293b; color: #e2e8f0; }
    .rst { background: transparent; color: #94a3b8; font-size: 14px; padding: 10px 18px; }
  </style>
</head>
<body>
  <div class="label">Tap Counter</div>
  <div class="count" id="val">0</div>
  <div class="row">
    <button class="dec" id="minus">-1</button>
    <button class="inc" id="plus">+1</button>
  </div>
  <button class="rst" id="reset">Reset</button>
  <script>
    const key = 'packapk_counter_val';
    let count = parseInt(localStorage.getItem(key) || '0', 10) || 0;
    const el = document.getElementById('val');
    const render = () => { el.textContent = String(count); localStorage.setItem(key, String(count)); };
    document.getElementById('plus').onclick = () => { count++; render(); };
    document.getElementById('minus').onclick = () => { count--; render(); };
    document.getElementById('reset').onclick = () => { count = 0; render(); };
    render();
  </script>
</body>
</html>`,
      },
    ],
  },
  notes: {
    name: 'Pocket Notes',
    files: [
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'pocket-notes', version: '1.0.0', dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' } }, null, 2),
      },
      {
        path: 'index.html',
        content: `<!doctype html><html><head><title>Pocket Notes</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>`,
      },
      {
        path: 'src/main.tsx',
        content: `import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
createRoot(document.getElementById('root')!).render(<App />);`,
      },
      {
        path: 'src/App.tsx',
        content: `import React, { useState, useEffect } from 'react';

interface Note { id: string; text: string; created: string; }

export default function App() {
  const [notes, setNotes] = useState<Note[]>(() => {
    try { return JSON.parse(localStorage.getItem('pocket_notes') || '[]'); } catch { return []; }
  });
  const [draft, setDraft] = useState('');

  useEffect(() => {
    localStorage.setItem('pocket_notes', JSON.stringify(notes));
  }, [notes]);

  const addNote = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    setNotes([{ id: String(Date.now()), text: trimmed, created: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }, ...notes]);
    setDraft('');
  };

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', color: '#0f172a', padding: '20px', fontFamily: 'system-ui, sans-serif' }}>
      <h1 style={{ fontSize: '24px', margin: '0 0 16px' }}>Pocket Notes</h1>
      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addNote()}
          placeholder="Write a quick note..."
          style={{ flex: 1, padding: '12px 14px', borderRadius: '10px', border: '1px solid #cbd5e1', fontSize: '15px' }}
        />
        <button
          onClick={addNote}
          style={{ padding: '12px 18px', borderRadius: '10px', border: 'none', background: '#15803d', color: '#fff', fontWeight: 600, fontSize: '15px' }}
        >
          Add
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {notes.length === 0 && (
          <p style={{ color: '#64748b', fontSize: '14px' }}>No notes yet. Saved locally on your phone.</p>
        )}
        {notes.map((n) => (
          <div key={n.id} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
            <div>
              <div style={{ fontSize: '15px' }}>{n.text}</div>
              <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>{n.created}</div>
            </div>
            <button onClick={() => setNotes(notes.filter((x) => x.id !== n.id))} style={{ background: 'transparent', border: 'none', color: '#dc2626', fontSize: '13px', fontWeight: 600 }}>Delete</button>
          </div>
        ))}
      </div>
    </div>
  );
}`,
      },
    ],
  },
};

function parseJsonArray(raw: unknown): unknown[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseRelativePaths(raw: unknown): string[] {
  return parseJsonArray(raw).map((x) => String(x));
}

function getBaseUrl(req: express.Request): string {
  const configured = process.env.APP_URL;
  if (configured && configured.startsWith('http')) {
    return configured.replace(/\/+$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

async function readUploadedProject(req: express.Request, uploaded: Express.Multer.File[]) {
  const relativePaths = parseRelativePaths(req.body?.relativePaths);
  const lastModified = parseJsonArray(req.body?.lastModified).map((x) => Number(x) || undefined);
  const virtualInputs = uploaded.map((f, idx) => ({
    originalname: f.originalname,
    buffer: f.buffer,
    relativePath: relativePaths[idx] || f.originalname,
    lastModified: lastModified[idx],
  }));
  const { files, projectRoot } = await extractFilesFromUploads(virtualInputs);
  const labelSource =
    typeof req.body?.label === 'string' && req.body.label
      ? req.body.label
      : uploaded.length === 1
        ? uploaded[0].originalname
        : relativePaths[0]?.split('/')[0] || 'web-app';
  const label = projectRoot ? projectRoot.split('/').pop()! : labelSource;
  return { files, projectRoot, label };
}

app.post('/api/inspect', upload.array('files', 5000), async (req, res) => {
  try {
    const uploaded = (req.files as Express.Multer.File[]) || [];
    const { files, projectRoot, label } = await readUploadedProject(req, uploaded);
    const inspection: ProjectInspection = inspectProject(files, label, projectRoot);
    const uploadId = cacheUpload(files, projectRoot, label);
    res.json({ inspection, uploadId });
  } catch (err) {
    res.status(400).json(errorPayload(err, 'inspect'));
  }
});

app.get('/api/templates/:templateId', (req, res) => {
  const tpl = STARTER_TEMPLATES[req.params.templateId];
  if (!tpl) {
    res.status(404).json({ error: 'Template not found.' });
    return;
  }
  const files = tpl.files.map((f) => ({ path: f.path, data: Buffer.from(f.content, 'utf8') }));
  const inspection = inspectProject(files, tpl.name);
  res.json({
    templateId: req.params.templateId,
    name: tpl.name,
    files: tpl.files,
    inspection,
  });
});

async function saveBuildArtifacts(buildResult: BuildResult) {
  const apkPath = path.resolve(BUILDS_DIR, `${buildResult.id}.apk`);
  const srcPath = path.resolve(BUILDS_DIR, `${buildResult.id}-source.zip`);
  const previewPath = path.resolve(BUILDS_DIR, `${buildResult.id}-preview.html`);
  const wwwDir = path.resolve(BUILDS_DIR, `${buildResult.id}-www`);
  for (const p of [apkPath, srcPath, previewPath, wwwDir]) {
    if (!p.startsWith(BUILDS_DIR + path.sep)) throw new Error('Invalid build storage path.');
  }
  await fs.promises.writeFile(apkPath, buildResult.apkBuffer);
  await fs.promises.writeFile(srcPath, buildResult.sourceZipBuffer);
  await fs.promises.writeFile(previewPath, buildResult.previewHtml, 'utf8');
  // Keep the real web assets so the live preview loads images/fonts exactly like the APK
  for (const asset of buildResult.assets) {
    const dest = path.resolve(wwwDir, asset.zipPath);
    if (!dest.startsWith(wwwDir + path.sep)) continue;
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, asset.zipPath === 'index.html' ? Buffer.from(buildResult.previewHtml, 'utf8') : asset.data);
  }

  const { apkBuffer: _a, sourceZipBuffer: _s, previewHtml: _p, assets: _w, ...meta } = buildResult;
  void _a;
  void _s;
  void _p;
  void _w;
  buildsMap.set(buildResult.id, meta);

  const ordered = Array.from(buildsMap.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const old of ordered.slice(MAX_STORED_BUILDS)) {
    buildsMap.delete(old.id);
    removeBuildFiles(old.id);
  }
  persistBuildIndex();
  return meta;
}

async function buildResponse(req: express.Request, meta: StoredBuildMeta) {
  const downloadUrl = `${getBaseUrl(req)}/api/builds/${meta.id}/download`;
  const qrDataUrl = await QRCode.toDataURL(downloadUrl, {
    margin: 1,
    width: 240,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const hasWww = fs.existsSync(path.join(BUILDS_DIR, `${meta.id}-www`, 'index.html'));
  return {
    build: meta,
    downloadPath: `/api/builds/${meta.id}/download`,
    sourceDownloadPath: `/api/builds/${meta.id}/source`,
    previewPath: hasWww ? `/api/builds/${meta.id}/www/index.html` : `/api/builds/${meta.id}/preview`,
    downloadUrl,
    qrDataUrl,
  };
}

app.post(
  '/api/build',
  upload.fields([
    { name: 'files', maxCount: 5000 },
    { name: 'icon', maxCount: 1 },
  ]),
  async (req, res) => {
    const wantsStream = String(req.headers.accept || '').includes('application/x-ndjson');
    let stage: BuildStage = 'upload';
    let heartbeat: NodeJS.Timeout | null = null;
    const send = (obj: Record<string, unknown>) => {
      if (wantsStream && !res.writableEnded) res.write(JSON.stringify(obj) + '\n');
    };
    if (wantsStream) {
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      // Keep proxies from closing an idle connection during long npm installs
      heartbeat = setInterval(() => send({ type: 'ping' }), 10_000);
    }
    const progress = (s: BuildStage, message: string) => {
      stage = s;
      send({ type: 'progress', stage: s, message });
    };

    try {
      const filesMap = (req.files as Record<string, Express.Multer.File[]>) || {};
      const uploaded = filesMap.files || [];
      const iconFile = filesMap.icon?.[0] || null;
      const templateId = typeof req.body?.templateId === 'string' ? req.body.templateId : '';
      const uploadId = typeof req.body?.uploadId === 'string' ? req.body.uploadId : '';

      let virtualFiles: VirtualFile[];
      let label = 'web-app';
      let projectRoot = '';

      progress('upload', 'Reading project files');
      if (uploaded.length > 0) {
        const read = await readUploadedProject(req, uploaded);
        virtualFiles = read.files;
        label = read.label;
        projectRoot = read.projectRoot;
      } else if (uploadId && uploadCache.has(uploadId)) {
        const cached = uploadCache.get(uploadId)!;
        cached.expiresAt = Date.now() + UPLOAD_TTL_MS;
        virtualFiles = cached.files;
        label = cached.label;
        projectRoot = cached.projectRoot;
      } else if (templateId && STARTER_TEMPLATES[templateId]) {
        const tpl = STARTER_TEMPLATES[templateId];
        virtualFiles = tpl.files.map((f) => ({ path: f.path, data: Buffer.from(f.content, 'utf8') }));
        label = tpl.name;
      } else if (uploadId) {
        throw new BuildError('upload', 'NO_FILES', 'Your upload expired on the server.', {
          hint: 'UPLOAD_EXPIRED',
        });
      } else {
        throw new BuildError('upload', 'NO_FILES', 'Please upload a project zip, folder, or file first.');
      }

      progress('inspect', 'Inspecting project');
      const inspection = inspectProject(virtualFiles, label, projectRoot);

      let parsedPerms: string[] = ['android.permission.INTERNET'];
      if (typeof req.body?.permissions === 'string') {
        const arr = parseJsonArray(req.body.permissions);
        if (arr.length) parsedPerms = arr.map((x) => String(x));
      }

      const buildResult = await withBuildSlot(
        (pos) => progress('inspect', `Waiting for a free build slot (#${pos} in line)`),
        () =>
          withTimeout(
            buildApkPackage(
              virtualFiles,
              inspection,
              {
                appName: String(req.body?.appName || inspection.suggestedAppName),
                packageName: String(req.body?.packageName || inspection.suggestedPackageId),
                versionName: String(req.body?.versionName || inspection.suggestedVersion),
                versionCode: Number(req.body?.versionCode || 1),
                minSdkVersion: Number(req.body?.minSdkVersion || 24),
                targetSdkVersion: Number(req.body?.targetSdkVersion || 34),
                orientation: (req.body?.orientation as 'unspecified' | 'portrait' | 'landscape') || 'unspecified',
                fullscreen: req.body?.fullscreen === 'true',
                usesCleartextTraffic: req.body?.usesCleartextTraffic !== 'false',
                themeColor: String(req.body?.themeColor || '#15803d'),
                backgroundColor: String(req.body?.backgroundColor || '#ffffff'),
                permissions: parsedPerms,
                customIconPng: iconFile ? iconFile.buffer : null,
              },
              progress,
            ),
            BUILD_TIMEOUT_MS,
          ),
      );

      progress('package', 'Saving build');
      const meta = await saveBuildArtifacts(buildResult);
      const payload = await buildResponse(req, meta);
      if (wantsStream) {
        send({ type: 'result', ...payload });
        res.end();
      } else {
        res.json(payload);
      }
    } catch (err) {
      const payload = errorPayload(err, stage);
      if (!(err instanceof BuildError)) console.error('[packapk] build failed:', err);
      if (wantsStream) {
        send({ type: 'error', ...payload });
        res.end();
      } else {
        const status = err instanceof BuildError && ['upload', 'inspect'].includes(err.stage) ? 400 : 422;
        res.status(err instanceof BuildError ? status : 500).json(payload);
      }
    } finally {
      if (heartbeat) clearInterval(heartbeat);
    }
  },
);

app.get('/api/builds', (_req, res) => {
  const list = Array.from(buildsMap.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  res.json({ builds: list });
});

app.get('/api/builds/:id', async (req, res) => {
  const { id } = req.params;
  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid build ID.' });
    return;
  }
  const meta = buildsMap.get(id);
  if (!meta) {
    res.status(404).json({ error: 'Build not found.' });
    return;
  }
  res.json(await buildResponse(req, meta));
});

// Live preview: serves the exact web assets that went into the APK
app.get('/api/builds/:id/www/*', (req, res) => {
  const { id } = req.params;
  if (!UUID_RE.test(id)) {
    res.status(400).send('Invalid build ID');
    return;
  }
  const wwwDir = path.resolve(BUILDS_DIR, `${id}-www`);
  const rel = decodeURIComponent((req.params as Record<string, string>)[0] || 'index.html');
  const filePath = path.resolve(wwwDir, rel);
  if (!filePath.startsWith(wwwDir + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.status(404).send('Not found');
    return;
  }
  res.setHeader('Content-Type', getMimeType(filePath));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-cache');
  fs.createReadStream(filePath).pipe(res);
});


app.get('/api/builds/:id/download', (req, res) => {
  const { id } = req.params;
  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid build ID.' });
    return;
  }
  const meta = buildsMap.get(id);
  const apkPath = path.resolve(BUILDS_DIR, `${id}.apk`);
  if (!meta || !apkPath.startsWith(BUILDS_DIR + path.sep) || !fs.existsSync(apkPath)) {
    res.status(404).json({ error: 'APK file not found.' });
    return;
  }
  const safeName = meta.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('Content-Length', String(fs.statSync(apkPath).size));
  fs.createReadStream(apkPath).pipe(res);
});

app.get('/api/builds/:id/source', (req, res) => {
  const { id } = req.params;
  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid build ID.' });
    return;
  }
  const meta = buildsMap.get(id);
  const srcPath = path.resolve(BUILDS_DIR, `${id}-source.zip`);
  if (!meta || !srcPath.startsWith(BUILDS_DIR + path.sep) || !fs.existsSync(srcPath)) {
    res.status(404).json({ error: 'Source archive not found.' });
    return;
  }
  const safeName = meta.sourceFileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  fs.createReadStream(srcPath).pipe(res);
});

app.get('/api/builds/:id/preview', (req, res) => {
  const { id } = req.params;
  if (!UUID_RE.test(id)) {
    res.status(400).send('Invalid build ID');
    return;
  }
  const previewPath = path.resolve(BUILDS_DIR, `${id}-preview.html`);
  if (!previewPath.startsWith(BUILDS_DIR + path.sep) || !fs.existsSync(previewPath)) {
    res.status(404).send('Preview not found');
    return;
  }
  // Serve cleanly for preview iframe (isolation is enforced by the iframe sandbox attribute;
  // avoiding a duplicate CSP sandbox header prevents nested-frame frown-face errors in Chromium).
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(fs.readFileSync(previewPath, 'utf8'));
});

app.delete('/api/builds/:id', (req, res) => {
  const { id } = req.params;
  if (!UUID_RE.test(id)) {
    res.status(400).json({ error: 'Invalid build ID.' });
    return;
  }
  buildsMap.delete(id);
  removeBuildFiles(id);
  persistBuildIndex();
  res.json({ ok: true });
});

// Express JSON error handler for Multer size limits etc.
app.use((err: Error & { code?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'A file in the upload is larger than 120 MB.'
        : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_PART_COUNT'
          ? 'Too many files in one upload. Upload the project as a .zip instead.'
          : err.message;
    res.status(413).json({ error: msg, stage: 'upload', code: 'LIMIT', hint: 'Leave out node_modules and large media files.', details: [] });
    return;
  }
  res.status(400).json(errorPayload(err, 'upload'));
});

async function start() {
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));
  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`PackAPK server running. Open http://localhost:${PORT} in your browser.`);
  });
  // Builds with npm installs can take minutes; Node's default 5-minute request timeout would cut them off.
  server.requestTimeout = BUILD_TIMEOUT_MS + 5 * 60 * 1000;
  server.headersTimeout = 120_000;
  server.keepAliveTimeout = 65_000;
}

process.on('unhandledRejection', (reason) => {
  console.error('[packapk] unhandled rejection:', reason);
});

start();
