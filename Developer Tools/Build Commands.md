# Build Commands

Type these in a PowerShell 7 terminal opened in the project folder. The short names come from two functions in your PowerShell profile (`$PROFILE`); without them, type `.\builddev` and `.\buildrelease`.

## Everyday

```
builddev
```
Runs PackAPK for development at http://localhost:3000. Installs locked dependencies first if `node_modules` is missing. Stop with Ctrl+C.

```
buildrelease
```
Asks whether to make a release (y/N) and its name. It bumps the version, tests, builds `release\PackAPK.exe`, and for a release also writes `dist\<tag>.zip`, deletes the loose exe, and stages all changes in git (`git add -A`). A build-only run keeps the exe. It never commits or pushes.

## Options

```
buildrelease -ReleaseName "PackApk v1.0.2"
buildrelease -SkipTests
buildrelease -NoRelease
buildrelease -NoBump
```

## Other commands

```
npm install
npm run lint
npm test
npm run build
npm run exe
```

Zip an already built exe (add `-Force` to replace an existing zip):

```
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\packageRelease.ps1" -Name "PackApk v1.0.0" -Version "1.0.0"
```

## Publish on push (optional)

Needs `gh auth login` once. Turn on once per copy of the project:

```
git config core.hooksPath .githooks
```

Then commit and run `git push origin main`. A pending release is published to GitHub Releases. Log: `build\release-on-push.log`.
