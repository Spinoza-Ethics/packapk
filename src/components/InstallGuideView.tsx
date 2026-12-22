import { useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';

export function InstallGuideView() {
  const [copied, setCopied] = useState(false);
  const adbCommand = 'adb install -r my-app-v1.0.0.apk';

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(adbCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <div className="mx-auto w-full max-w-[820px] px-6 py-10">
      <h1 className="text-3xl font-bold tracking-tight text-white">
        Install guide
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-zinc-400">
        Every APK built here is signed with a persistent RSA-2048 key using APK Signature Scheme v1 and v2, so updates install cleanly over previous versions.
      </p>

      {/* Why Play Protect warns on sideloaded APKs */}
      <div className="mt-6 rounded-[22px] border border-emerald-500/20 bg-[#111714] p-6">
        <div className="flex items-start gap-3.5">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
          <div>
            <h2 className="text-base font-semibold text-white">
              Why Android shows an &ldquo;unrecognized app&rdquo; warning
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-zinc-300">
              Android and Google Play Protect show a caution screen on <span className="font-medium text-white">every</span> APK downloaded outside the Google Play Store—even apps compiled in Android Studio. It does not mean your app contains a virus; it only means Google has not reviewed or published this signing key on Play yet.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              To remove that prompt permanently for public distribution, download the <span className="text-zinc-200">Android source (.zip)</span> from any build, generate a release bundle (<span className="font-mono text-zinc-300">.aab</span>) in Android Studio, and upload it to Google Play Console.
            </p>
          </div>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-[22px] border border-white/[0.07] bg-[#131316] p-5">
          <div className="font-mono text-xs text-emerald-400">01</div>
          <h2 className="mt-2 text-base font-semibold text-white">Download to phone</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
            Scan the QR code after building to download directly, or send the <span className="font-mono text-xs text-zinc-200">.apk</span> via USB, Drive, or email.
          </p>
        </div>

        <div className="rounded-[22px] border border-white/[0.07] bg-[#131316] p-5">
          <div className="font-mono text-xs text-sky-400">02</div>
          <h2 className="mt-2 text-base font-semibold text-white">Allow source</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
            Tap the downloaded file. When prompted, open Settings and enable <span className="text-zinc-200">Allow from this source</span>.
          </p>
        </div>

        <div className="rounded-[22px] border border-white/[0.07] bg-[#131316] p-5">
          <div className="font-mono text-xs text-amber-400">03</div>
          <h2 className="mt-2 text-base font-semibold text-white">Confirm install</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
            If Play Protect prompts, choose <span className="text-zinc-200">More details</span> then <span className="text-zinc-200">Install anyway</span> to launch your app.
          </p>
        </div>
      </div>

      <div className="mt-6 rounded-[22px] border border-white/[0.07] bg-[#131316] p-6">
        <h2 className="text-base font-semibold text-white">Install over USB with ADB</h2>
        <p className="mt-1.5 text-sm text-zinc-400">
          With USB debugging enabled on your phone and Android Platform Tools installed:
        </p>
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0a0a0c] px-4 py-3 text-zinc-100">
          <code className="overflow-x-auto text-xs">{adbCommand}</code>
          <button
            type="button"
            onClick={copyCommand}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1c1c21] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#27272e]"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>
    </div>
  );
}
