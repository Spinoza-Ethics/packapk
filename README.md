# PackAPK

## What it is
PackAPK turns a website or web app you made (React, Vite, TypeScript, Tailwind, or plain HTML) into an Android app file (an **APK**). You can install that file on your phone.

Think of it like a gift-wrapping machine: you put your web app in, and it comes out wrapped as a real phone app.

## What you need first
- **Node.js** version 22 or newer: https://nodejs.org
- Internet access while building, so PackAPK can download the npm packages your app uses.

## How to use it
1. Install the parts PackAPK needs (one time):
   ```
   npm install
   ```
2. Start it:
   ```
   npm run dev
   ```
3. Open http://localhost:3000 in your browser.
4. Drop in your project. A `.zip`, a whole folder, or a single `.html`/`.tsx` file all work. You don't need to remove `node_modules`, because PackAPK skips it for you.
5. Pick a name and icon, then press **Build installable APK**.
6. Download the APK, or scan the QR code with your phone, and install it.

## Quick tips
- **What builds?** Vite + React + TypeScript apps, Create React App apps, Google AI Studio exports, plain HTML/CSS/JS, and already-built `dist/` folders. The npm packages listed in your `package.json` are installed automatically.
- **The build failed.** Read the red box. It says which step failed and gives a hint. Click **Show details** to see the exact file and line. Fix that line and build again.
- **"Could not find packages ..."**: add the package to `dependencies` in your `package.json` and check the spelling.
- **Vue, Svelte, or Astro?** Run `npm run build` on your computer first, then upload the `dist/` folder.
- **App shows a dark error screen on the phone?** That screen shows the JavaScript error your app hit. Fix it in your code and rebuild.
- **Updating an app already on your phone?** Choose **Update? Yes** so it installs over the old one.
- **Secrets:** anything your app's code can read (like `VITE_` keys) ends up inside the APK. Anyone with the APK can read it.

## For developers
- `npm test` runs the build pipeline tests. `npm run lint` checks types. `npm run build` builds the UI.
- `AgentDirectory.md` has the project map.
