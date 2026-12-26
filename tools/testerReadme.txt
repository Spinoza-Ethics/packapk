{{NAME}} (Windows 64-bit)
{{UNDERLINE}}

PackAPK turns a website or web app you made into an Android app file (an APK).
This package contains only:
  - PackAPK.exe
  - README.txt

Requirements
------------
- Windows 10 or 11 (64-bit). No installer or admin rights needed.
- Internet access while building an APK, so PackAPK can download any extra npm
  packages your app uses. Most common packages (React, Tailwind, lucide-react,
  Google Gen AI) are already included.
- If your project imports other, less common npm packages, install Node.js 22
  or newer (which includes npm) from https://nodejs.org first.

How to start
------------
1. Extract this zip to a folder you can write to (for example, your Desktop or
   Documents folder).
2. Double-click PackAPK.exe.
   - The first launch unpacks its files once (a few seconds) into
     %LOCALAPPDATA%\PackAPK.
   - A black console window opens and your browser opens PackAPK automatically.
   - If the browser does not open by itself, go to http://localhost:3000 or use
     the address printed in the console window.

How to stop
-----------
Close the black console window. That stops PackAPK.

If you double-click PackAPK.exe while it is already running, it just reopens
the page in your browser.

How to make an APK
------------------
1. Drop in your project. A .zip file, a whole folder, or a single
   .html/.tsx file all work. You do not need to remove node_modules; PackAPK
   skips it for you.
2. Pick a name and icon, then press "Build installable APK".
3. Click "Download APK". The file is saved on your computer (usually in your
   Downloads folder).
4. Move the APK to your phone by USB cable, cloud storage (Google Drive,
   OneDrive, Dropbox), or email.
5. On your phone, open Downloads or the Files app and tap the APK. If Android
   blocks installs, allow "Install unknown apps" for the app you are using
   (Files, Drive, or your email app). If Play Protect warns you, tap
   "More details", then "Install anyway".

Windows SmartScreen warning
---------------------------
PackAPK.exe is not signed with a paid certificate, so Windows may show
"Windows protected your PC" on first launch. Click "More info", then "Run
anyway".

Where PackAPK keeps files
-------------------------
- Runtime files: %LOCALAPPDATA%\PackAPK
- Build history and the signing key: %TEMP%\packapk-builds

You can delete the %LOCALAPPDATA%\PackAPK folder to reclaim space. Keep the
temp build folder if you want to update an app you already installed on your
phone, because it holds the signing key.

Privacy and network
-------------------
PackAPK runs locally on your computer at http://localhost:<port>. It does not
upload your project to a PackAPK service. When your app needs a package that
is not built in, PackAPK downloads it from the npm registry.

Version
-------
{{VERSION}}
