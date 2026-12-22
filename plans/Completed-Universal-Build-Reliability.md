# Universal Build Reliability for Vite / React / TypeScript Apps

## Goal
Any ordinary Vite/React/TS (or plain HTML/JS) upload builds into a working APK. When something cannot be built, the user sees a precise, actionable reason, never a silent stop or a blank app.

## Root causes found (all addressed)
1. Bare imports only resolved from PackAPK's own `node_modules`, so any other npm package failed.
2. Errors were truncated to 400 chars with no file or line information.
3. A 500-file multer limit, a double upload, and Node's 5-minute request timeout made long builds and big uploads fail partway.
4. Lossy CSS: all `.css` imports were stripped, files were concatenated alphabetically, and `url()`, CSS modules, Sass and Less were not supported.
5. Runtime gaps: an IIFE build with no top-level-await support, plus missing `process.env`, `global`, `import.meta.env`, Node built-ins, `import.meta.glob`, and `?raw`/`?url` imports.
6. Aliases: only `@/` worked. `tsconfig.app.json` paths, `extends`, and vite.config aliases were ignored.
7. Brittle entry detection, and no support for a nested project root.
8. Tailwind CDN, the import map, and the inline Tailwind config were dropped from `<head>`.
9. `BrowserRouter` blank-screened under `file://`.
10. dist mode: the module script regex depended on attribute order, and failures were swallowed silently.
11. Progress was faked, there was no queue or timeout, and the preview HTML was returned inline.
12. Not in the original plan: `esbuild` and `tailwindcss` were devDependencies, but the server needs them at runtime.

## Decisions
- npm resolution: `npm install --ignore-scripts` on demand into a hashed cache. React is pinned to the server copy.
- Uploaded code and config are never executed. vite, tailwind and tsconfig files are parsed statically.
- No typechecking during the build.
- The Android shell (`dex.ts`) is unchanged.

## Steps
- [x] 0. Test harness: `npm test` (node:test via tsx). npm is stubbed, and a real-registry test is opt-in.
- [x] 1. Structured `BuildError` (`errors.ts`), with file:line:col details shown in the UI.
- [x] 2. Project root and entry discovery (`project.ts`): nested root, any script attribute order, inline modules, CRA `public/index.html`, Vue/Svelte message, stale-dist detection.
- [x] 3. Dependency resolver (`deps.ts`): cache, semver subset, importmap versions, retry on a bad version or a 404 package, Windows-safe spawn and tree kill.
- [x] 4. esbuild hardening (`bundler.ts`, `plugins.ts`, `config.ts`):
  - Resolution: tsconfig paths, vite aliases and defines, `.env` (public vars only), builtins and polyfills, query suffixes, glob, `import.meta.url`, case and baseUrl fallbacks.
  - Output: TLA retries as an ESM build, a newer target when needed, and missing packages are installed then the build retries.
- [x] 5. CSS (`css.ts`): esbuild bundles CSS in import order. Tailwind v4 and v3 directives, CDN, `tailwind.config` translated to `@theme`, allowed plugins, `@apply`, Sass/Less, CSS modules.
- [x] 6. HTML head fidelity (`html.ts`): only the entry scripts, import map, modulepreload, local stylesheets and Tailwind CDN are replaced; everything else is kept.
- [x] 7. Runtime adapters: BrowserRouter is mapped to HashRouter, plus `process`/`global` shims, a startup error overlay, and file:// URL rewriting in HTML, CSS and JS.
- [x] 8. Prebuilt mode: every local module script is re-bundled, dynamic chunks are followed, crossorigin is stripped, base paths are handled, and CSS `url()` is rebased.
- [x] 9. Upload robustness: client-side zip and folder drop (`src/upload.ts`), `uploadId` cache, zip-bomb pre-check, a 5000-file limit.
- [x] 10. Lifecycle: concurrency queue, build timeout, NDJSON real progress with heartbeat, server request timeout raised, preview served from `/api/builds/:id/www/*`.
- [x] 11. Tests: 25 fixtures pass, plus the real npm test (react-router-dom, date-fns).
- [x] 12. Docs: `AgentDirectory.md` and `README.md`.

## Validation done
`npm run lint`, `npm test` (25/25), `PACKAPK_TEST_NPM=1` real install test, `npm run build`, and an HTTP smoke test (inspect → cached-upload NDJSON build → preview and asset served → expired-upload error).

## Remaining risks
- The host needs `npm` and outbound network for packages that PackAPK doesn't ship. Without them, the user gets a clear warning or error.
- Heuristics (static config parsing, glob expansion, router swap) cover common patterns, not every possible config.
- Not tested on a physical device in this pass.
