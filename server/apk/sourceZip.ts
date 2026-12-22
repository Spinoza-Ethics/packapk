/**
 * Generates an optional clean Android Studio / Gradle source project (.zip)
 * wrapping the same bundled web assets, for developers who want to customize
 * native Java/Kotlin code or build an AAB for Google Play.
 */

import JSZip from 'jszip';
import type { BundledAsset } from './bundler.js';
import type { GeneratedIconSet } from './icons.js';

export interface SourceZipConfig {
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
  permissions: string[];
}

function escapeXml(str: string): string {
  return str.replace(/[<>&"']/g, (ch) =>
    ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch === '"' ? '&quot;' : '&apos;',
  );
}

export async function buildAndroidStudioSourceZip(
  config: SourceZipConfig,
  assets: BundledAsset[],
  iconSet: GeneratedIconSet,
): Promise<Buffer> {
  const zip = new JSZip();
  const pkgPath = config.packageName.replace(/\./g, '/');

  zip.file(
    'settings.gradle',
    `rootProject.name = ${JSON.stringify(config.appName)}\ninclude ':app'\n`,
  );

  zip.file(
    'build.gradle',
    `buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath 'com.android.tools.build:gradle:8.5.0'
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}
`,
  );

  zip.file(
    'app/build.gradle',
    `plugins {
    id 'com.android.application'
}

android {
    namespace '${config.packageName}'
    compileSdk ${config.targetSdkVersion}

    defaultConfig {
        applicationId '${config.packageName}'
        minSdk ${config.minSdkVersion}
        targetSdk ${config.targetSdkVersion}
        versionCode ${config.versionCode}
        versionName '${config.versionName}'
    }

    buildTypes {
        release {
            minifyEnabled false
        }
    }
}
`,
  );

  const permLines = config.permissions
    .map((p) => `    <uses-permission android:name="${escapeXml(p)}" />`)
    .join('\n');
  const orientAttr =
    config.orientation === 'unspecified'
      ? ''
      : `\n            android:screenOrientation="${config.orientation}"`;
  const themeRef = config.fullscreen
    ? '@android:style/Theme.DeviceDefault.NoActionBar.Fullscreen'
    : '@android:style/Theme.DeviceDefault.NoActionBar';

  zip.file(
    'app/src/main/AndroidManifest.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
${permLines}

    <application
        android:allowBackup="true"
        android:hardwareAccelerated="true"
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="${themeRef}"
        android:usesCleartextTraffic="${config.usesCleartextTraffic}">
        <activity
            android:name=".MainActivity"
            android:configChanges="orientation|screenSize|keyboardHidden|screenLayout|smallestScreenSize"
            android:exported="true"${orientAttr}>
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`,
  );

  zip.file(
    'app/src/main/res/values/strings.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escapeXml(config.appName)}</string>
</resources>
`,
  );

  zip.file(
    `app/src/main/java/${pkgPath}/MainActivity.java`,
    `package ${config.packageName};

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window window = getWindow();
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        window.setStatusBarColor(Color.parseColor("${config.themeColor}"));

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setMediaPlaybackRequiresUserGesture(false);

        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        webView.loadUrl("file:///android_asset/www/index.html");
        setContentView(webView);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
`,
  );

  for (const icon of iconSet.icons) {
    zip.file(`app/src/main/${icon.path.replace(/-v4\//, '/')}`, icon.data);
  }

  for (const asset of assets) {
    zip.file(`app/src/main/assets/www/${asset.zipPath}`, asset.data);
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
