# Decisions

## shadcn/ui + Pine & Paper + Geist (2026-12-26)
- Use shadcn/ui (Radix primitives, Tailwind v4 tokens) for accessible dialogs, selects, switches, tabs, and alerts instead of hand-rolling them.
- Pine & Paper: warm paper neutrals + deep evergreen in light mode, pine-tinted charcoal + soft sage in dark mode, so the tool stops looking like a generic dark AI scaffold; semantic amber/red only for meaning.
- Self-host Geist Variable and Geist Mono Variable (Fontsource) to drop the three Google Fonts requests and keep the UI identical offline.

## shadcn CLI v4.24.1 quirks (2026-12-26)
- Init generated `components.json` but tried to install with bun because the repo has a `bun.lock`; dependencies were installed with npm and components added after temporarily moving `bun.lock`.
- Generated components import `cn` from the `cn` package and use `data-open`/`data-checked`/`data-active` variants; `src/index.css` defines those mappings from shadcn's `tailwind.css` so Radix `data-state` attributes style correctly.
- Two generated files were patched because Tailwind 4.3 does not compile chained `group-data-*` + custom variants and Radix measured a self-referencing height: accordion content inner div drops `h-(--radix-accordion-content-height)`, switch thumb uses `data-[state=checked]:translate-x-[calc(100%_-_2px)]`.

## Test fixture update (2026-12-26)
- `server/apk/bundler.test.ts` Vite fixture now imports `classnames` instead of `clsx`, because `clsx` is now present in PackAPK's own `node_modules` via shadcn's `class-variance-authority` dependency, so uploaded apps using it no longer need an external install.
- The test still checks that two missing packages are installed and stubbed, so coverage is unchanged; no server code changed.

## Release zip packaging (2026-12-26)
- Tester releases are zipped into `dist/<tag>.zip` by `scripts/packageRelease.ps1`, using temp staging with only `PackAPK.exe` and a generated `README.txt`.
- The script validates the release name (no control chars or forbidden filename characters; spaces become hyphens), checks the zip entries, and refuses to replace an existing zip unless `-Force` is passed.

## Exe kept out of git (2026-12-26)
- The exe exceeds GitHub's 100 MB limit and is already inside the release zip, so a release deletes it and `release/` is git-ignored.
