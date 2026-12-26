# PackAPK

## What it is
PackAPK turns a website or web app you made (React, Vite, TypeScript, Tailwind, or plain HTML) into an Android app file (an **APK**). You can install that file on your phone.

Think of it like a gift-wrapping machine: you put your web app in, and it comes out wrapped as a real phone app.

[![Screenshot-2026-12-26-014700.png](https://i.postimg.cc/pV9CyJ9d/Screenshot-2026-12-26-014700.png)](https://postimg.cc/grW8TRH9)

## What you need first
- **Windows 10 or 11 (64-bit)** to use the ready-made app. Nothing else needs to be installed.
- **Internet access while building**, so PackAPK can download any extra npm packages your app uses. Most common packages (React, Tailwind, lucide-react, Google Gen AI) are already included.
- A project that imports other, less common npm packages needs **Node.js 22 or newer** (which includes `npm`) installed on the PC: https://nodejs.org

## How to use it (easiest way, no setup)
1. Download the newest **`PackApk` zip** from the [release page](https://github.com/Spinoza-Ethics/packapk/releases), then right-click it and choose **Extract All**. Put the extracted **`PackAPK.exe`** somewhere easy to find, like your Desktop. The zip contains just `PackAPK.exe` and a short `README.txt`.
2. Double-click **`PackAPK.exe`**.
   - The first launch unpacks its files once (a few seconds).
   - A black console window opens, and your browser opens PackAPK automatically.
   - If the browser does not open by itself, go to <http://localhost:3000>.
3. Drop in your project. A `.zip`, a whole folder, or a single `.html`/`.tsx` file all work. You don't need to remove `node_modules`, because PackAPK skips it for you.
4. Pick a name and icon, then press **Build installable APK**.
5. Click **Download APK**. The file is saved on your computer (usually in your **Downloads** folder).
6. Move the APK file to your phone using one of these methods:
   - **USB cable (no internet needed):** connect your phone to the PC, unlock the phone, choose **File transfer** if prompted, and copy the APK into your phone's **Download** folder.
   - **Google Drive or cloud storage:** upload the APK to Google Drive, OneDrive, Dropbox, or another cloud folder. Open that folder on your phone and download the file.
   - **Email:** email the APK to yourself as an attachment, open that email on your phone, and download the attachment.
7. On your phone, open **Downloads** or the Files app and tap the APK.
   - If Android says installs are blocked, tap **Settings** and turn on **Allow from this source** for the app you are using (Files, Drive, or your email app).
   - If Play Protect warns you, tap **More details**, then **Install anyway**.
8. When you are done, close the black console window to stop PackAPK.

Double-clicking the exe again while it is running just reopens the page in your browser.

## How to use it from source (for developers)
You only need this if you want to change PackAPK itself; the exe above needs no setup.

1. Install the parts PackAPK needs (one time):
   ```
   npm install
   ```
2. Start it (this also does step 1 for you if you skipped it):
   ```
   .\builddev
   ```
   On Mac or Linux, use `npm run dev`.
3. Open <http://localhost:3000> in your browser.
4. Follow steps 3-7 above to build an APK and move it to your phone.

## Quick tips
- **Light or dark?** Click the moon or sun icon at the top right. PackAPK remembers your choice.
- **See past builds?** Click **Builds** in the top bar to reopen, download, or delete APKs you already built. Click **Install guide** for step-by-step help.
- **The browser didn't open?** Look at the black window for the address (normally <http://localhost:3000>) and type it into your browser.
- **Does my phone need to be on the same Wi-Fi?** No. PackAPK runs only on your computer. Download the APK on the PC, then move it to your phone by USB, cloud storage, or email.
- **Can't find the APK on your phone?** Open the Files app and look in **Downloads**. With Google Drive or email, download the file first, then tap it. For USB, use a cable that supports data (some cables only charge) and choose **File transfer** on the phone.
- **Phone says it can't install unknown apps?** Tap **Settings** in the pop-up and allow installs from the app you are using to open the APK (Files, Drive, or email), then go back and tap **Install**.
- **Windows says "Windows protected your PC"?** This happens because the exe is not signed with a paid certificate. Click **More info**, then **Run anyway**.
- **What builds?** Vite + React + TypeScript apps, Create React App apps, Google AI Studio exports, plain HTML/CSS/JS, and already-built `dist/` folders. The npm packages listed in your `package.json` are installed automatically. React, react-dom, Tailwind, lucide-react, and Google Gen AI are built in.
- **The build failed.** Read the red box. It says which step failed and gives a hint. Click **Show details** to see the exact file and line. Fix that line and build again.
- **"Could not find packages ..."**: add the package to `dependencies` in your `package.json` and check the spelling. If it is not one of the built-in packages, install Node.js so PackAPK can download it.
- **Vue, Svelte, or Astro?** Run `npm run build` on your computer first, then upload the `dist/` folder.
- **App shows a dark error screen on the phone?** That screen shows the JavaScript error your app hit. Fix it in your code and rebuild.
- **Updating an app already on your phone?** Turn on **Update an existing app** when building so it installs over the old one.
- **Secrets:** anything your app's code can read (like `VITE_` keys) ends up inside the APK. Anyone with the APK can read it.
- **Where does the exe put its files?** On first run it unpacks to `%LOCALAPPDATA%\PackAPK`. Build history and the signing key live in your temp folder (`%TEMP%\packapk-builds`). You can delete the `%LOCALAPPDATA%\PackAPK` folder to reclaim space; keep the temp build folder if you want to update an app you already installed on your phone, because it holds the signing key.
- **Mac or Linux?** The ready-made exe is for Windows 64-bit. On other systems, use the source steps above.

## For developers
- **Exact copy-paste commands:** see [`Developer Tools/Build Commands.md`](Developer%20Tools/Build%20Commands.md).
- `npm test` runs the build pipeline tests. `npm run lint` checks types. `npm run build` builds the UI.
- `npm run exe` builds `release/PackAPK.exe` (Windows x64). The exe is not saved in git; a release deletes it after putting it in the zip. It builds the UI, bundles the server, and packs the server, UI, and runtime packages into one self-contained Node executable. The first build needs internet access once to fetch the `postject` injector tool.
- One-command release: `.\buildrelease` asks whether to make a release and its name (or pass `-ReleaseName "PackApk v1.0.1"`; add `-SkipTests` to skip tests). It bumps the version in `package.json`, builds the exe, writes `dist\<name>.zip` with `PackAPK.exe` and a `README.txt`, and stages your changes in git. It never commits or pushes.
- Manual zip (after `npm run exe`): `powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\packageRelease.ps1" -Name "PackApk v1.0.0" -Version "1.0.0"`. It refuses to overwrite an existing zip unless `-Force` is passed.
- Publish on push (optional): run `git config core.hooksPath .githooks` once, then `git push origin main` creates the GitHub Release with `gh` for a pending build (see `Developer Tools/Build Commands.md`). `buildrelease` itself never pushes or publishes.
- `AgentDirectory.md` has the project map.
