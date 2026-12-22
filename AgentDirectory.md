# AgentDirectory

## Overview
- PackAPK is a web app that turns an uploaded web project (zip, folder, or single HTML/JS/TSX file) into a signed, installable Android APK.
- An Express server bundles the project with esbuild, wraps it in a hand-built WebView shell (DEX, binary manifest, resources), and signs it with v1 and v2 schemes. Everything is implemented in TypeScript; no Android SDK or Gradle is involved.
- The React UI (Vite + Tailwind v4) handles upload, app settings, build progress, a live preview, and the build history.

## Stack and commands
- Node 22+ (tested on 24), TypeScript, React 19, Vite 8, Tailwind 4, Express 4, esbuild 0.28.
- `npm install`: installs dependencies. esbuild/vite peer ranges must agree; keep `esbuild` at `^0.27 || ^0.28`.
- `npm run dev` / `npm start`: `tsx server.ts` on `PORT` (default 3000). It serves the API and, in dev, the Vite UI middleware.
- `npm run build`: builds the UI into `dist/`. Production mode is `NODE_ENV=production` with `dist/index.html` present.
- `npm run lint`: `tsc --noEmit`.
- `npm test`: `tsx --test server/apk/*.test.ts`. npm is stubbed, so the suite runs offline. `PACKAPK_TEST_NPM=1` adds a real-registry test.
- Windows: npm is spawned through `cmd.exe /d /s /c` (see `server/apk/deps.ts`).

## Directory structure
```
server.ts              Express API: upload cache, build queue/timeout, NDJSON progress, build storage, preview
server/apk/
  project.ts           Upload extraction (zip-bomb/traversal guards), project-root pick, inspectProject
  bundler.ts           Pipelines: bundleSource (esbuild) + bundleStatic (dist/HTML), fallback between them
  plugins.ts           esbuild plugins: aliases, public "/x", ?raw/?url/?react, assets, node builtins,
                       BrowserRouter->HashRouter, import.meta.glob/url, letter-case + baseUrl fallbacks
  deps.ts              On-demand `npm install --ignore-scripts` into a hashed cache; semver subset; importmap
  css.ts               Tailwind v4 compile (also v3 directives / CDN), tailwind.config -> @theme, Sass/Less
  config.ts            Static readers: tsconfig (extends/references/paths), vite.config alias/define, .env, JS literal parser
  html.ts              Runtime shim, error overlay, mobile meta, file:// URL rewriting, HTML stripping
  errors.ts            BuildError (stage/code/hint/details) + esbuild message formatting
  builder.ts           Orchestrates bundle -> icons -> manifest/resources/DEX -> zip -> sign
  axml.ts arsc.ts dex.ts  Binary AndroidManifest, resources.arsc, hand-assembled WebView DEX
  zip.ts signer.ts     APK zip writer (alignment) and v1/v2 signing (node-forge)
  icons.ts sourceZip.ts  Launcher icons; downloadable Android Studio source project
  bundler.test.ts      node:test suite (fixtures for Vite, CRA, AI Studio, dist, errors, e2e APK)
src/                   React UI: App.tsx (single page), upload.ts (drop/zip/NDJSON), types.ts, components/
plans/                 Work plans (Status-Plan-Name.md)
```

## Architecture
- Upload: the browser filters junk folders and zips multi-file uploads (`src/upload.ts`), then POSTs to `/api/inspect`. The server extracts and inspects the project and caches the files under an `uploadId` (30 min TTL).
- Build: POST `/api/build` with `uploadId` (falls back to re-upload when the server returns hint `UPLOAD_EXPIRED`). With `Accept: application/x-ndjson`, the server streams `{type:"progress"|"result"|"error"}` lines plus pings. It allows at most `PACKAPK_MAX_CONCURRENT_BUILDS` (default 2) concurrent builds and times out after `PACKAPK_BUILD_TIMEOUT_MS`.
- Source pipeline (`bundleSource`):
  1. Read config statically.
  2. Scan pass (esbuild, externals recorded, no npm) to find bare imports and catch syntax and missing-file errors early.
  3. `ensureDependencies`: anything not satisfied by the server's own `node_modules` is installed.
  4. Real build, IIFE es2020. It retries as an inline ESM module on top-level await, and retries once with any newly missing packages.
  5. CSS is inlined in `<style>`, JS in `<script>`. JS goes to `app.js` when over 8 MB.
- React, react-dom and scheduler always come from the server copy (single React).
- Static pipeline: copies the dist/HTML folder, re-bundles local `type="module"` scripts into one classic script (file:// cannot load modules), and rewrites root/base-prefixed URLs to `./`.
- Previews are served from `/api/builds/:id/www/*`, which holds the exact APK web assets.

## Conventions
- Server code is ESM with `.js` import suffixes. Throw `BuildError` for anything user-facing.
- Never execute uploaded code or config (vite/tailwind/postcss configs are parsed as text). npm always runs with `--ignore-scripts` and fixed argv.
- esbuild `onResolve`/`onLoad` filters are Go regexes: no lookahead or lookbehind.
- Plugins that re-resolve pass `pluginData: { packapkInner: true }` to avoid recursion.

## Common edit points
- New file type or import suffix: `plugins.ts` (`ASSET_EXTS`, `queryPlugin`) and the loaders in `bundler.ts`.
- New entry/layout detection: `project.ts` (`SOURCE_CANDIDATES`, `inspectProject`, `selectProjectRoot`).
- Error wording/hints: `errors.ts`. UI rendering of errors: `App.tsx` (error alert block).
- Allowed Tailwind plugins: `ALLOWED_TW_PLUGINS` in `css.ts`.
- Android shell behavior: `dex.ts` (fragile, hand-assembled bytecode) and the manifest in `builder.ts`/`axml.ts`.

## Gotchas
- `esbuild` and `tailwindcss` are runtime dependencies of the server (bundling happens at request time). Do not move them back to devDependencies.
- npm cache: `os.tmpdir()/packapk-npm-cache` (override with `PACKAPK_NPM_CACHE_DIR`; keeps 30 sets). `PACKAPK_DISABLE_NPM=1` disables installs. `PACKAPK_NPM_TIMEOUT_MS` sets the install timeout.
- Builds are stored in `os.tmpdir()/packapk-builds` (last 25). The signing key also lives there (see `signer.ts`).
- `.env*` files from uploads are never copied into the APK. Only `VITE_*`/`REACT_APP_*`/`PUBLIC_*` values plus explicit `vite.config` `define` entries are embedded, matching Vite.
- Env vars: `PORT`, `APP_URL` (QR/download links), `NODE_ENV`, `DISABLE_HMR`, plus the `PACKAPK_*` vars above.
- Case-insensitive import fallback only triggers on Linux (Windows/macOS file systems already resolve it).
- `vite.config.ts` header comments (AI Studio) say not to remove the asset-copy plugin or the HMR settings.
