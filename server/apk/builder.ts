/**
 * End-to-end APK build pipeline orchestrator.
 */

import crypto from 'node:crypto';
import { buildAndroidManifest } from './axml.js';
import { APP_ICON_RES_ID, APP_NAME_RES_ID, buildResourcesArsc } from './arsc.js';
import { buildWebViewActivityDex } from './dex.js';
import { generateIconSet, hexToArgb } from './icons.js';
import { buildAndSignApk } from './signer.js';
import { buildAndroidStudioSourceZip } from './sourceZip.js';
import {
  bundleProjectForAndroid,
  sanitizePackageId,
  type BundledAsset,
  type ProgressFn,
  type ProjectInspection,
  type VirtualFile,
} from './bundler.js';
import { BuildError } from './errors.js';
import type { ZipEntryInput, ZipEntryMeta } from './zip.js';

export interface BuildOptions {
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  orientation: 'unspecified' | 'portrait' | 'landscape';
  fullscreen: boolean;
  usesCleartextTraffic: boolean;
  themeColor: string;
  backgroundColor: string;
  permissions: string[];
  customIconPng?: Buffer | null;
}

export interface BuildResult {
  id: string;
  fileName: string;
  sourceFileName: string;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdkVersion: number;
  targetSdkVersion: number;
  sizeBytes: number;
  sha256: string;
  certFingerprintSha256: string;
  signingScheme: string;
  detectedType: string;
  entryCount: number;
  createdAt: string;
  durationMs: number;
  iconPreviewDataUrl: string;
  warnings: string[];
  entries: ZipEntryMeta[];
  previewHtml: string;
  /** Final web assets (assets/www/), kept so the live preview can serve them. */
  assets: BundledAsset[];
  apkBuffer: Buffer;
  sourceZipBuffer: Buffer;
}

const ALLOWED_PERMISSIONS = new Set([
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
]);

function injectBuildInfoOverlay(
  html: string,
  info: {
    appName: string;
    packageName: string;
    versionName: string;
    versionCode: number;
    builtAtIso: string;
  },
): string {
  const payload = JSON.stringify(info).replace(/</g, '\\u003c');
  const script = `<script>(function(){try{if(document.getElementById('__pk_build_badge__'))return;var d=${payload};function mount(){if(!document.body||document.getElementById('__pk_build_badge__'))return;var dt=new Date(d.builtAtIso);var stamp=isNaN(dt.getTime())?'':dt.toLocaleDateString(undefined,{month:'short',day:'numeric'})+' '+dt.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});var el=document.createElement('div');el.id='__pk_build_badge__';el.setAttribute('aria-hidden','true');el.style.cssText='position:fixed;left:max(12px,env(safe-area-inset-left,0px));bottom:max(12px,env(safe-area-inset-bottom,0px));z-index:2147483646;pointer-events:none;user-select:none;-webkit-user-select:none;max-width:min(264px,calc(100vw - 24px));padding:9px 11px;border-radius:12px;background:rgba(10,10,13,0.84);border:1px solid rgba(255,255,255,0.14);box-shadow:0 8px 24px rgba(0,0,0,0.45);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:#f4f4f5;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;line-height:1.35;transform:translateZ(0);opacity:1;transition:opacity 0.35s ease;';var top=document.createElement('div');top.style.cssText='display:flex;align-items:baseline;justify-content:space-between;gap:10px;';var nameEl=document.createElement('span');nameEl.style.cssText='font-family:system-ui,-apple-system,sans-serif;font-size:12px;font-weight:700;color:#ffffff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';nameEl.textContent=d.appName;var verEl=document.createElement('span');verEl.style.cssText='font-size:11px;font-weight:600;color:#34d399;white-space:nowrap;flex-shrink:0;';verEl.textContent='v'+d.versionName;top.appendChild(nameEl);top.appendChild(verEl);var meta=document.createElement('div');meta.style.cssText='margin-top:2px;font-size:10px;color:#d4d4d8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';meta.textContent='Build #'+d.versionCode+(stamp?' \u00b7 '+stamp:'');var pkg=document.createElement('div');pkg.style.cssText='margin-top:1px;font-size:9.5px;color:#a1a1aa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';pkg.textContent=d.packageName;el.appendChild(top);el.appendChild(meta);el.appendChild(pkg);document.body.appendChild(el);setTimeout(function(){el.style.opacity='0';setTimeout(function(){if(el.parentNode)el.parentNode.removeChild(el);},380);},5000);}if(document.body){mount();}else{document.addEventListener('DOMContentLoaded',mount,{once:true});}}catch(e){}})();</script>`;

  const lower = html.toLowerCase();
  const bodyIdx = lower.lastIndexOf('</body>');
  if (bodyIdx !== -1) {
    return html.slice(0, bodyIdx) + script + html.slice(bodyIdx);
  }
  const htmlIdx = lower.lastIndexOf('</html>');
  if (htmlIdx !== -1) {
    return html.slice(0, htmlIdx) + script + html.slice(htmlIdx);
  }
  return html + script;
}

export async function buildApkPackage(
  files: VirtualFile[],
  inspection: ProjectInspection,
  rawOptions: BuildOptions,
  onProgress?: ProgressFn,
): Promise<BuildResult> {
  const progress: ProgressFn = onProgress ?? (() => {});
  const start = Date.now();
  const id = crypto.randomUUID();
  const builtAtIso = new Date().toISOString();

  const appName = (rawOptions.appName || inspection.suggestedAppName).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 48) || 'My App';
  const packageName = sanitizePackageId(rawOptions.packageName, appName);
  const rawVersion = String(rawOptions.versionName || '').trim().replace(/^v/i, '');
  const versionName = /^\d+(\.\d+){0,3}(-[a-zA-Z0-9.]+)?$/.test(rawVersion) ? rawVersion : '1.0.0';
  const versionCode = Math.max(1, Math.min(2147483647, Math.floor(Number(rawOptions.versionCode) || 1)));
  const minSdkVersion = Math.max(24, Math.min(34, Math.floor(Number(rawOptions.minSdkVersion) || 24)));
  const targetSdkVersion = Math.max(minSdkVersion, Math.min(35, Math.floor(Number(rawOptions.targetSdkVersion) || 34)));
  const orientation = ['unspecified', 'portrait', 'landscape'].includes(rawOptions.orientation)
    ? rawOptions.orientation
    : 'unspecified';
  const themeColor = /^#[0-9a-fA-F]{6}$/.test(rawOptions.themeColor) ? rawOptions.themeColor : '#15803d';
  const backgroundColor = /^#[0-9a-fA-F]{6}$/.test(rawOptions.backgroundColor)
    ? rawOptions.backgroundColor
    : '#ffffff';
  const permissions = Array.from(
    new Set([
      'android.permission.INTERNET',
      ...(rawOptions.permissions || []).filter((p) => ALLOWED_PERMISSIONS.has(p)),
    ]),
  );

  // 1. Bundle uploaded web app into Android-ready WebView assets
  const { assets: rawAssets, previewHtml: rawPreviewHtml, bundleWarnings } = await bundleProjectForAndroid(
    files,
    inspection,
    appName,
    themeColor,
    progress,
  );
  if (!rawAssets.some((a) => a.zipPath === 'index.html')) {
    throw new BuildError('package', 'INTERNAL', 'The bundled app has no index.html.');
  }
  progress('package', 'Generating launcher icons and Android manifest');

  const overlayInfo = {
    appName,
    packageName,
    versionName,
    versionCode,
    builtAtIso,
  };

  const assets = rawAssets.map((asset) =>
    asset.zipPath === 'index.html'
      ? { ...asset, data: Buffer.from(injectBuildInfoOverlay(asset.data.toString('utf8'), overlayInfo), 'utf8') }
      : asset,
  );
  const previewHtml = injectBuildInfoOverlay(rawPreviewHtml, overlayInfo);

  // 2. Generate launcher icons across mdpi..xxxhdpi
  const iconSet = generateIconSet(appName, themeColor, rawOptions.customIconPng ?? null);

  // 3. Compile AndroidManifest.xml (AXML), resources.arsc, and classes.dex
  const manifestXml = buildAndroidManifest({
    packageName,
    versionCode,
    versionName,
    minSdkVersion,
    targetSdkVersion,
    appName,
    activityClass: 'com.packapk.shell.MainActivity',
    orientation,
    fullscreen: Boolean(rawOptions.fullscreen),
    usesCleartextTraffic: Boolean(rawOptions.usesCleartextTraffic),
    permissions,
    appNameResId: APP_NAME_RES_ID,
    appIconResId: APP_ICON_RES_ID,
  });

  const resourcesArsc = buildResourcesArsc(packageName, appName, iconSet.densityPaths);

  const classesDex = buildWebViewActivityDex({
    classDescriptor: 'Lcom/packapk/shell/MainActivity;',
    startUrl: 'file:///android_asset/www/index.html',
    statusBarColorArgb: hexToArgb(themeColor, '#0f172a'),
    backgroundColorArgb: hexToArgb(backgroundColor, '#ffffff'),
  });

  // 4. Assemble ZIP entries (resources.arsc & PNGs uncompressed & 4-byte aligned!)
  const zipEntries: ZipEntryInput[] = [
    { name: 'AndroidManifest.xml', data: manifestXml, store: false },
    { name: 'classes.dex', data: classesDex, store: false },
    { name: 'resources.arsc', data: resourcesArsc, store: true, align: 4 },
    ...iconSet.icons.map((ic) => ({
      name: ic.path,
      data: ic.data,
      store: true,
      align: 4,
    })),
    ...assets.map((asset) => {
      const shouldStore = /\.(png|jpg|jpeg|webp|gif|mp3|mp4|woff2)$/i.test(asset.zipPath);
      return {
        name: `assets/www/${asset.zipPath}`,
        data: asset.data,
        store: shouldStore,
        align: shouldStore ? 4 : 1,
      };
    }),
  ];

  // 5. Sign APK with v1 (JAR PKCS#7) + v2 (APK Signature Scheme v2)
  progress('sign', 'Signing APK (v1 + v2)');
  const { apkBuffer, entries, sha256, certFingerprintSha256 } = buildAndSignApk(
    zipEntries,
    appName,
  );

  // 6. Generate optional Android Studio Gradle source project zip
  const sourceZipBuffer = await buildAndroidStudioSourceZip(
    {
      appName,
      packageName,
      versionName,
      versionCode,
      minSdkVersion,
      targetSdkVersion,
      orientation,
      fullscreen: Boolean(rawOptions.fullscreen),
      usesCleartextTraffic: Boolean(rawOptions.usesCleartextTraffic),
      themeColor,
      permissions,
    },
    assets,
    iconSet,
  );

  const safeSlug = appName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'app';

  return {
    id,
    fileName: `${safeSlug}-v${versionName}.apk`,
    sourceFileName: `${safeSlug}-android-source.zip`,
    appName,
    packageName,
    versionName,
    versionCode,
    minSdkVersion,
    targetSdkVersion,
    sizeBytes: apkBuffer.length,
    sha256,
    certFingerprintSha256,
    signingScheme: 'v1 (JAR) + v2 (APK Signature Scheme)',
    detectedType: inspection.detectedType,
    entryCount: entries.length,
    createdAt: new Date().toISOString(),
    durationMs: Date.now() - start,
    iconPreviewDataUrl: iconSet.previewDataUrl,
    warnings: bundleWarnings,
    entries,
    previewHtml,
    assets,
    apkBuffer,
    sourceZipBuffer,
  };
}
