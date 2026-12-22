import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import QRCode from 'qrcode';
import { createServer as createViteServer } from 'vite';
import {
  extractFilesFromUploads,
  inspectProject,
  type ProjectInspection,
} from './server/apk/bundler.js';
import { buildApkPackage, type BuildResult } from './server/apk/builder.js';

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Persistent temporary storage for built APKs (metadata + binary artifacts)
const BUILDS_DIR = path.join(os.tmpdir(), 'packapk-builds');
fs.mkdirSync(BUILDS_DIR, { recursive: true });

const INDEX_FILE = path.join(BUILDS_DIR, 'index.json');
type StoredBuildMeta = Omit<BuildResult, 'apkBuffer' | 'sourceZipBuffer' | 'previewHtml'>;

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
    fs.writeFileSync(INDEX_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    // ignore disk errors
  }
}

loadStoredBuilds();

// Keep memory uploads bounded (60 MB max total payload, max 500 multipart parts)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 500,
    fieldSize: 2 * 1024 * 1024,
  },
});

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

function parseRelativePaths(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

function getBaseUrl(req: express.Request): string {
  const configured = process.env.APP_URL;
  if (configured && configured.startsWith('http')) {
    return configured.replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

app.post('/api/inspect', upload.array('files', 500), async (req, res) => {
  try {
    const uploaded = (req.files as Express.Multer.File[]) || [];
    const relativePaths = parseRelativePaths(req.body?.relativePaths);
    const virtualInputs = uploaded.map((f, idx) => ({
      originalname: f.originalname,
      buffer: f.buffer,
      relativePath: relativePaths[idx] || f.originalname,
    }));

    const files = await extractFilesFromUploads(virtualInputs);
    const label = uploaded.length === 1 ? uploaded[0].originalname : relativePaths[0]?.split('/')[0] || 'web-app';
    const inspection: ProjectInspection = inspectProject(files, label);
    res.json({ inspection });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to inspect project.';
    res.status(400).json({ error: message });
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

app.post(
  '/api/build',
  upload.fields([
    { name: 'files', maxCount: 500 },
    { name: 'icon', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const filesMap = (req.files as Record<string, Express.Multer.File[]>) || {};
      const uploaded = filesMap.files || [];
      const iconFile = filesMap.icon?.[0] || null;
      const templateId = typeof req.body?.templateId === 'string' ? req.body.templateId : '';

      let virtualFiles;
      let label = 'web-app';

      if (uploaded.length > 0) {
        const relativePaths = parseRelativePaths(req.body?.relativePaths);
        const virtualInputs = uploaded.map((f, idx) => ({
          originalname: f.originalname,
          buffer: f.buffer,
          relativePath: relativePaths[idx] || f.originalname,
        }));
        virtualFiles = await extractFilesFromUploads(virtualInputs);
        label = uploaded.length === 1 ? uploaded[0].originalname : relativePaths[0]?.split('/')[0] || 'web-app';
      } else if (templateId && STARTER_TEMPLATES[templateId]) {
        const tpl = STARTER_TEMPLATES[templateId];
        virtualFiles = tpl.files.map((f) => ({ path: f.path, data: Buffer.from(f.content, 'utf8') }));
        label = tpl.name;
      } else {
        res.status(400).json({ error: 'Please upload a project zip, folder, or file first.' });
        return;
      }

      const inspection = inspectProject(virtualFiles, label);

      let parsedPerms: string[] = ['android.permission.INTERNET'];
      if (typeof req.body?.permissions === 'string') {
        try {
          const arr = JSON.parse(req.body.permissions);
          if (Array.isArray(arr)) parsedPerms = arr.map((x) => String(x));
        } catch {
          // keep default
        }
      }

      const buildResult = await buildApkPackage(virtualFiles, inspection, {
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
      });

      // Persist APK, source zip, and preview HTML on disk
      const apkPath = path.resolve(BUILDS_DIR, `${buildResult.id}.apk`);
      const srcPath = path.resolve(BUILDS_DIR, `${buildResult.id}-source.zip`);
      const previewPath = path.resolve(BUILDS_DIR, `${buildResult.id}-preview.html`);

      if (
        !apkPath.startsWith(BUILDS_DIR + path.sep) ||
        !srcPath.startsWith(BUILDS_DIR + path.sep) ||
        !previewPath.startsWith(BUILDS_DIR + path.sep)
      ) {
        throw new Error('Invalid build storage path.');
      }

      fs.writeFileSync(apkPath, buildResult.apkBuffer);
      fs.writeFileSync(srcPath, buildResult.sourceZipBuffer);
      fs.writeFileSync(previewPath, buildResult.previewHtml, 'utf8');

      const { apkBuffer: _a, sourceZipBuffer: _s, previewHtml: _p, ...meta } = buildResult;
      void _a;
      void _s;
      void _p;
      buildsMap.set(buildResult.id, meta);

      // Keep at most 25 recent builds on disk
      const ordered = Array.from(buildsMap.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      );
      for (const old of ordered.slice(25)) {
        buildsMap.delete(old.id);
        for (const suffix of ['.apk', '-source.zip', '-preview.html']) {
          const p = path.join(BUILDS_DIR, `${old.id}${suffix}`);
          if (fs.existsSync(p)) fs.unlinkSync(p);
        }
      }
      persistBuildIndex();

      const downloadUrl = `${getBaseUrl(req)}/api/builds/${buildResult.id}/download`;
      const qrDataUrl = await QRCode.toDataURL(downloadUrl, {
        margin: 1,
        width: 240,
        color: { dark: '#0f172a', light: '#ffffff' },
      });

      res.json({
        build: meta,
        downloadPath: `/api/builds/${buildResult.id}/download`,
        sourceDownloadPath: `/api/builds/${buildResult.id}/source`,
        previewPath: `/api/builds/${buildResult.id}/preview`,
        previewHtml: buildResult.previewHtml,
        downloadUrl,
        qrDataUrl,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'APK build failed.';
      res.status(500).json({ error: message });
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
  const downloadUrl = `${getBaseUrl(req)}/api/builds/${id}/download`;
  const qrDataUrl = await QRCode.toDataURL(downloadUrl, {
    margin: 1,
    width: 240,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const previewPathOnDisk = path.resolve(BUILDS_DIR, `${id}-preview.html`);
  const previewHtml =
    previewPathOnDisk.startsWith(BUILDS_DIR + path.sep) && fs.existsSync(previewPathOnDisk)
      ? fs.readFileSync(previewPathOnDisk, 'utf8')
      : '';
  res.json({
    build: meta,
    downloadPath: `/api/builds/${id}/download`,
    sourceDownloadPath: `/api/builds/${id}/source`,
    previewPath: `/api/builds/${id}/preview`,
    previewHtml,
    downloadUrl,
    qrDataUrl,
  });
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
  for (const suffix of ['.apk', '-source.zip', '-preview.html']) {
    const p = path.resolve(BUILDS_DIR, `${id}${suffix}`);
    if (p.startsWith(BUILDS_DIR + path.sep) && fs.existsSync(p)) {
      fs.unlinkSync(p);
    }
  }
  persistBuildIndex();
  res.json({ ok: true });
});

// Express JSON error handler for Multer size limits etc.
app.use((err: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) return next(err);
  res.status(400).json({ error: err.message || 'Upload error.' });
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`PackAPK server running on http://0.0.0.0:${PORT}`);
  });
}

start();
