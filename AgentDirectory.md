# AgentDirectory

## Overview
- PackAPK is a web app that turns an uploaded web project (zip, folder, or single HTML/JS/TSX file) into a signed, installable Android APK.
- An Express server bundles the project with esbuild, wraps it in a hand-built WebView shell (DEX, binary manifest, resources), and signs it with v1 and v2 schemes. Everything is implemented in TypeScript; no Android SDK or Gradle is involved.
- The React UI (Vite + Tailwind v4 + shadcn/ui) handles upload, app settings, build progress, a live preview, build history, and the install guide. Routes are hash-based (`#/`, `#/builds`, `#/guide`) in `src/hooks/useHashRoute.ts`. Theme (`packapk-theme`) is applied by an inline pre-paint script in `index.html` and toggled in the header. Readiness is computed from the two real checks in `src/lib/buildReadiness.ts`; build errors render in `ErrorAlert.tsx`.
- `release/PackAPK.exe` is a standalone Windows x64 build that embeds the server, UI, and runtime npm packages, so people can try PackAPK without installing Node.js or running `npm install`.

## Stack and commands
- Node 22+ (tested on 24), TypeScript, React 19, Vite 8, Tailwind 4, shadcn/ui (radix-ui primitives), Express 4, esbuild 0.28. UI uses self-hosted Geist/Geist Mono via Fontsource.
- `npm install`: installs dependencies. esbuild/vite peer ranges must agree; keep `esbuild` at `^0.27 || ^0.28`.
- `npm run dev` / `npm start`: `tsx server.ts` on `PORT` (default 3000). It serves the API and, in dev, the Vite UI middleware (Vite is imported dynamically only in this branch).
- `npm run build`: builds the UI into `dist/`. Production mode is `NODE_ENV=production` with `dist/index.html` present.
- `npm run lint`: `tsc --noEmit`.
- `npm test`: `tsx --test server/apk/*.test.ts`. npm is stubbed, so the suite runs offline. `PACKAPK_TEST_NPM=1` adds a real-registry test.
- `npm run exe`: builds `release/PackAPK.exe` (Windows x64; other hosts get `release/PackAPK`). It runs `vite build`, bundles `server.ts` with esbuild (bare packages external), packs server + `dist/` + a runtime-closure of `node_modules` into a `PAPK1` archive, creates a Node SEA blob, and injects it into a copy of `process.execPath` with `npx postject@1.0.0-alpha.6` (needs network once). It clears `build\` and `dist\` on the way. Run `npm run exe` after changing server or UI code.
- `.\builddev` (`dev.ps1`): `npm ci` if `node_modules` is missing, then `npm run dev`. `.\buildrelease` wraps `build.ps1`. Command list: `Developer Tools/Build Commands.md`.
- `.\build.ps1 [-SkipTests] [-NoBump] [-NoRelease] [-ReleaseName "<name>"] [-Version "<x.y.z>"]`: one-command release. Bumps the `package.json` patch version, runs tests (unless `-SkipTests`), runs `npm run exe`, then stages `PackAPK.exe` + generated `README.txt` into `dist\<tag>.zip` (tag = release name with spaces as `-`; default `PackApk-v<version>`) and records `build\publish-name.txt` + `build\publish-release.txt`. `-ReleaseName` implies a release and asks nothing; `-NoRelease` or a name of `no` builds without a zip. Run interactively with no name, it asks `Make a GitHub Release from this build? (y/N)` then `Release name? (or no for build only)`; redirected input is never prompted. Failed or build-only runs clear pending markers. Prints `[n/N]` steps; a successful release deletes `release\PackAPK.exe` and ends with `git add -A`. The `.cmd` wrappers clear `PSModulePath` (PowerShell 7 parent breaks Windows PowerShell modules).
- `powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\packageRelease.ps1" -Name "<Release Name>" -Version "<version>" [-Force]`: validates the release name, fills `tools\testerReadme.txt` with name/version, stages `release/PackAPK.exe` + `README.txt`, writes `dist\<tag>.zip` with only those two files, and runs the secret check (entry list, forbidden payload filenames, README key patterns). A failed check deletes the zip and prints no secret. Refuses to overwrite an existing zip unless `-Force`. Run after `npm run exe`; the Vite build clears `dist/`.
- `git config core.hooksPath .githooks` (ask before running): enables `.githooks\pre-push`, which calls `tools\release_on_push.ps1`. On a push that includes `main` with pending markers, a detached waiter confirms the push landed, creates the GitHub Release with `gh release create <tag> dist\<tag>.zip --title <name>`, clears the markers, and logs to `build\release-on-push.log`. Exact commands: `Developer Tools/Build Commands.md`.
- Windows: npm is spawned through `cmd.exe /d /s /c` (see `server/apk/deps.ts`).

## Directory structure
```
server.ts              Express API: upload cache, build queue/timeout, NDJSON progress, build storage, preview,
                       starter templates; serves dist/ in production and Vite middleware in dev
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
scripts/
  buildExe.mjs         Standalone exe builder: runtime package closure, PAPK1 payload archive, SEA blob + postject
  seaBootstrap.cjs     Embedded SEA launcher: unpacks payload once to %LOCALAPPDATA%\PackAPK\runtime-<hash>,
                       picks a free port, sets NODE_ENV=production, starts server.mjs, opens the browser
  packageRelease.ps1   Tester zip packager: name rules, README from tools\testerReadme.txt, dist\<tag>.zip,
                       entry-list + secret scan (deletes bad zip), refuses overwrite without -Force
tools/
  testerReadme.txt     Tester README template ({{NAME}}, {{UNDERLINE}}, {{VERSION}} filled by packageRelease.ps1)
  release_on_push.ps1  Push-to-publish helper called by .githooks\pre-push: waits for main to land, gh release create
.githooks/pre-push     Git hook: hands pushed refs to tools\release_on_push.ps1 (enabled via core.hooksPath)
src/                   React UI entry: main.tsx (imports Geist + index.css), App.tsx (shell/state/handlers, ~500 lines),
                       index.css (Tailwind v4 + shadcn tokens/palette + data-state custom variants), upload.ts, types.ts
  hooks/
    useHashRoute.ts    Hash routing (#/, #/builds, #/guide) with hashchange + Back/Forward support
  lib/
    theme.ts           Light/dark theme storage (localStorage key packapk-theme) + OS preference fallback
    buildReadiness.ts  Package-ID validation/hints, readiness checks, focusChecklistTarget
    utils.ts           Standard shadcn cn() helper (clsx + tailwind-merge); generated ui/ files import cn from "cn"
  components/
    SiteHeader.tsx     Sticky header: brand, route pills + build count, ThemeToggle, conditional "New build"
    ThemeToggle.tsx    Ghost icon toggle (Sun/Moon, tooltip + aria-label)
    PageHeading.tsx    Builder page h1 + subheading
    ErrorAlert.tsx     Destructive API error Alert with stage/code badge, hint, Show/Hide details
    TransferCards.tsx  Shared USB/cloud/email transfer cards (used by BuildResultView + InstallGuideView)
    PhonePreview.tsx   Phone frame + Home/Live app Tabs + preview Dialog (focus trap/restore, Escape)
    BuildsView.tsx     Build history: search, table, skeleton/empty/no-match, delete AlertDialog + toasts
    InstallGuideView.tsx Install guide cards, Play Protect info Alert, ADB copy button
    builder/
      UploadCard.tsx       Step 1 Project card: drop zone, zip/files + folder pickers, inspect summary, file list
      AppDetailsCard.tsx   Step 2 App details: identity/look controls + Advanced Android accordion
      BuildCard.tsx        Step 3 Build: blocker checklist, build button, stage/progress checklist
      BuildResultView.tsx  Result: Download APK/source, stats, transfer guidance, metadata/SHA copy, contents table
    ui/                shadcn generated components (accordion, alert, alert-dialog, badge, button, card, checkbox,
                       collapsible, dialog, input, label, progress, radio-group, select, separator, skeleton, sonner,
                       switch, table, tabs, tooltip). Local patches: accordion inner height and switch thumb translate.
components.json        shadcn config (style radix-nova, Tailwind CSS src/index.css, aliases to src/)
docs/decisions.md      Short decision log (palette, shadcn CLI quirks, test fixture change)
dist/                  Built UI (vite build); served in production and packed into the exe. Also holds tester release zips
                       such as PackApk-v1.0.0.zip; recreate the zip after rebuilding (Vite clears dist/)
release/PackAPK.exe    Built standalone executable (Windows x64, ~102 MB); git-ignored, deleted after a release zip
.gitattributes         LFS rule for the exe (older commits) and LF line endings for .githooks
plans/                 Work plans (first line is `Status: Incomplete` or `Status: Completed`)
Developer Tools/       Build Commands.md: exact copy-paste install/run/test/build/release/publish commands (not shipped)
build.ps1              One-command release: version bump, tests (-SkipTests), npm run exe, tester zip, interactive
                       release prompts, pending-release markers, git add; never commits or publishes
dev.ps1                Installs locked deps if missing, runs the dev server
builddev.cmd, buildrelease.cmd  Short wrappers for dev.ps1 and build.ps1
build/                 Pending-release markers (publish-name.txt, publish-release.txt) and release-on-push.log; git-ignored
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
- Build results (`buildResponse` in `server.ts`) return only relative `downloadPath`, `sourceDownloadPath`, and `previewPath`. The server listens on `127.0.0.1` only. There is no QR code or phone download link: the user downloads the APK on the PC and moves it to the phone manually (USB, cloud storage, or email).
- Standalone exe startup (`scripts/seaBootstrap.cjs`): probes `localhost:3000-3020` (or `PORT`) for an existing PackAPK via `GET /api/builds` and just opens the browser if found. Otherwise it extracts the embedded `payload.pak` to `%LOCALAPPDATA%\PackAPK\runtime-<payload-hash>` on first run, changes cwd there, sets `NODE_ENV=production` and `PORT`, imports `server.mjs` (the bundled server), then opens the browser. `PACKAPK_NO_BROWSER=1` skips the browser.
- Tester release packaging (`scripts/packageRelease.ps1`): trims the release name, rejects empty/`..`/control characters and `\ / : * ? " < > | ~ ^ [ ] { } @`, turns runs of spaces into hyphens, fills `tools\testerReadme.txt` (`{{NAME}}`, `{{UNDERLINE}}`, `{{VERSION}}`), copies `release/PackAPK.exe` plus the generated `README.txt` into a temp staging folder, zips only those two files into `dist/<tag>.zip`, then verifies the entries and scans for secrets (forbidden `.env`/key/credential names in the zip and in the exe's `PAPK1` payload header, key patterns in `README.txt`); a failed check deletes the zip without printing the secret. Refuses to overwrite an existing zip unless `-Force`.
- Publish on push (`tools\release_on_push.ps1`, called by `.githooks\pre-push`): when the pushed refs include `refs/heads/main` and `build\publish-release.txt`/`publish-name.txt` exist, the hook starts a hidden waiter that polls `git ls-remote <remote> refs/heads/main` for the pushed commit (5 min), then runs `gh release create <tag> dist\<tag>.zip --title <name> --notes ...`, clears the markers, and logs to `build\release-on-push.log`. Pushes not including `main` or with no pending release exit silently. Requires `gh auth login` and `git config core.hooksPath .githooks` (only when asked).
- The exe payload's `node_modules` is built from `RUNTIME_PACKAGES` in `scripts/buildExe.mjs` plus their dependency closure: react, react-dom, scheduler, lucide-react, @google/genai, tailwindcss, @tailwindcss/oxide, esbuild, express, jszip, multer, node-forge, pngjs. Native platform binaries (esbuild.exe, oxide .node) are included for the build host.

## Conventions
- Server code is ESM with `.js` import suffixes. Throw `BuildError` for anything user-facing.
- UI: the `@` alias points at `src/` (`vite.config.ts`, `tsconfig.json`). Colors/radii come from tokens in `src/index.css` (Pine & Paper); keep literal colors only for brand swatches, defaults, and the phone mock. Use shadcn components from `src/components/ui/` and icons-only buttons need `aria-label` (+ Tooltip).
- `src/index.css` must keep the `@custom-variant data-open/data-closed/data-checked/data-unchecked/data-active/data-horizontal/data-vertical` blocks so shadcn's Radix state classes compile. Generated ui files import `cn` from the `cn` package; `@/lib/utils` keeps the standard clsx + tailwind-merge helper for custom code.
- Never execute uploaded code or config (vite/tailwind/postcss configs are parsed as text). npm always runs with `--ignore-scripts` and fixed argv.
- esbuild `onResolve`/`onLoad` filters are Go regexes: no lookahead or lookbehind.
- Plugins that re-resolve pass `pluginData: { packapkInner: true }` to avoid recursion.

## Common edit points
- New file type or import suffix: `plugins.ts` (`ASSET_EXTS`, `queryPlugin`) and the loaders in `bundler.ts`.
- New entry/layout detection: `project.ts` (`SOURCE_CANDIDATES`, `inspectProject`, `selectProjectRoot`).
- Error wording/hints: `errors.ts`. UI rendering of errors: `src/components/ErrorAlert.tsx` (plus inline field/icon errors in `AppDetailsCard.tsx`).
- Palette/theme/fonts: tokens in `src/index.css`, theme helper `src/lib/theme.ts`, pre-paint script in `index.html`.
- Upload/form/build UI: `src/components/builder/` cards; build state/handlers stay in `src/App.tsx`. Preview chrome/dialog: `src/components/PhonePreview.tsx`. Empty/error/result states: `BuildCard.tsx`, `BuildsView.tsx`, `BuildResultView.tsx`.
- Manual transfer guidance: `src/components/TransferCards.tsx` (used by result + install guide), and `README.md` step 6.
- New shadcn component: run `npx shadcn@latest add <name>` (move `bun.lock` aside first so the CLI uses npm, then restore it).
- Allowed Tailwind plugins: `ALLOWED_TW_PLUGINS` in `css.ts`.
- Android shell behavior: `dex.ts` (fragile, hand-assembled bytecode) and the manifest in `builder.ts`/`axml.ts`.
- Exe/runtime packaging: `scripts/buildExe.mjs` (package list, file filters, payload format) and `scripts/seaBootstrap.cjs` (launcher behavior, port pick, browser opening). Tester zip layout, secret scan, and README placeholders: `scripts/packageRelease.ps1`; tester README wording: `tools\testerReadme.txt`; build/release script: `build.ps1`; push publishing: `tools\release_on_push.ps1` + `.githooks\pre-push`; command docs: `Developer Tools\Build Commands.md`.

## Gotchas
- `esbuild` and `tailwindcss` are runtime dependencies of the server (bundling happens at request time). Do not move them back to devDependencies.
- Keep `vite` out of top-level imports in `server.ts`: it is imported only inside the non-production branch. A static import breaks the standalone exe, which does not ship Vite.
- Any new npm package the bundled server imports at runtime must be added to `RUNTIME_PACKAGES` in `scripts/buildExe.mjs` (and `package.json`); server bundle imports stay external and resolve from the extracted runtime `node_modules`.
- `server.ts` serves `path.resolve('dist')` in production, so the standalone bootstrap `chdir`s to the extracted runtime folder before importing `server.mjs`.
- The exe payload is built from the host's installed `node_modules` (host os/cpu optional deps only, `.map`/`.d.ts`/README/CHANGELOG skipped, wasm32 oxide skipped). `npm run exe` on Windows produces the Windows x64 exe.
- `release/PackAPK.exe` is unsigned, so Windows SmartScreen may warn on first launch.
- GitHub rejects git pushes of files over 100 MB, so the ~102 MB exe is git-ignored and ships only in the release zip. Older commits hold it in Git LFS: `.githooks\pre-push` must keep calling `git lfs pre-push`, because `core.hooksPath` replaces LFS's own hook. `builddev`/`buildrelease` without `.\` are functions in the user's PowerShell 7 profile.
- `npm run build` and `npm run exe` clear `dist/`, including any tester zip; rerun `scripts/packageRelease.ps1` after rebuilding. The script refuses to overwrite an existing zip unless `-Force` is passed. `npm run exe` also removes `build/`, so release-record files must be written after the final build.
- The tester zip contains only `PackAPK.exe` and a generated `README.txt`; `Developer Tools/` and project sources are never staged. Secret-scanning the raw exe can match random `AKIA...` strings in the Node runtime binary's embedded base64 data; the PAPK1 payload entries scan clean, so the secret check inspects payload entry names plus the `README.txt` text, not the raw exe bytes.
- `build.ps1` prompts only when run interactively (no `-ReleaseName`/`-NoRelease` and stdin is not redirected) and never commits, pushes, or runs `gh` (its only git call is `git add -A` after a release). Publishing happens only through the optional pre-push hook after `git config core.hooksPath .githooks`; the waiter requires `gh` on PATH, logs to `build\release-on-push.log`, and leaves the pending markers in place if the push or `gh` fails so the next push retries.
- On PCs without Node.js/npm, uploaded apps that import packages outside the bundled runtime set cannot install them; `deps.ts` warns/errors clearly.
- npm cache: `os.tmpdir()/packapk-npm-cache` (override with `PACKAPK_NPM_CACHE_DIR`; keeps 30 sets). `PACKAPK_DISABLE_NPM=1` disables installs. `PACKAPK_NPM_TIMEOUT_MS` sets the install timeout.
- Builds are stored in `os.tmpdir()/packapk-builds` (last 25). The signing key also lives there (see `signer.ts`), so deleting the temp folder changes the key and breaks in-place app updates.
- `.env*` files from uploads are never copied into the APK. Only `VITE_*`/`REACT_APP_*`/`PUBLIC_*` values plus explicit `vite.config` `define` entries are embedded, matching Vite.
- Env vars: `PORT`, `NODE_ENV`, `DISABLE_HMR`, plus the `PACKAPK_*` vars above. The standalone exe also honors `PACKAPK_NO_BROWSER=1` and extracts its runtime under `%LOCALAPPDATA%\PackAPK`.
- shadcn CLI gotcha: `bun.lock` exists in the repo, so the CLI tries `bun` (not installed); temporarily rename `bun.lock` when adding components via npx shadcn, or install with npm and re-add `bun.lock`. Generated `accordion.tsx` (inner div height removed) and `switch.tsx` (thumb translate via `data-[state=checked]`) contain fixes for Tailwind 4.3 + Radix quirks; re-check them if regenerating components.
- `clsx` is in root `node_modules` via shadcn's `class-variance-authority`, so `server/apk/bundler.test.ts` uses `classnames` in its external-package fixture. The UI bundle triggers a >500 kB Vite chunk-size warning (radix-ui unified); not an error.
- Phone transfer is manual on purpose (QR/LAN sharing was removed because it was slow and unreliable on user networks). Keep the server bound to `127.0.0.1` and the UI copy focused on downloading on the PC, then USB/cloud/email to the phone.
- Case-insensitive import fallback only triggers on Linux (Windows/macOS file systems already resolve it).
- `vite.config.ts` header comments (AI Studio) say not to remove the asset-copy plugin or the HMR settings.

Last checked: 2026-12-26
