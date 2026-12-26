import { useState } from 'react';
import { Check, Copy, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { TransferCards } from './TransferCards';

export function InstallGuideView() {
  const [copied, setCopied] = useState(false);
  const adbCommand = 'adb install -r my-app-v1.0.0.apk';

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(adbCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast.success('Command copied to clipboard');
    } catch {
      // clipboard blocked
    }
  };

  return (
    <main className="mx-auto w-full max-w-[820px] px-4 py-10 sm:px-6">
      <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
        Install guide
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Every APK built here is signed with a persistent RSA-2048 key using APK Signature Scheme v1
        and v2, so updates install cleanly over previous versions.
      </p>

      <Alert className="mt-6 border-primary/25 bg-primary/5 p-4">
        <ShieldCheck className="text-primary" aria-hidden="true" />
        <AlertTitle className="text-base">
          Why Android shows an &ldquo;unrecognized app&rdquo; warning
        </AlertTitle>
        <AlertDescription className="mt-1.5 space-y-2 text-sm leading-relaxed">
          <p>
            Android and Google Play Protect show a caution screen on{' '}
            <span className="font-medium text-foreground">every</span> APK downloaded outside the
            Google Play Store—even apps compiled in Android Studio. It does not mean your app
            contains a virus; it only means Google has not reviewed or published this signing key on
            Play yet.
          </p>
          <p className="text-xs">
            To remove that prompt permanently for public distribution, download the{' '}
            <span className="text-foreground">Android source (.zip)</span> from any build, generate
            a release bundle (<span className="font-mono text-foreground/90">.aab</span>) in Android
            Studio, and upload it to Google Play Console.
          </p>
        </AlertDescription>
      </Alert>

      <Card className="mt-6 gap-4 p-5 sm:p-6">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Move the APK from your PC to your phone
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            PackAPK builds the file on your computer. Download the APK there first, then move it to
            your phone with whichever method is easiest:
          </p>
        </div>
        <TransferCards />
        <p className="text-xs leading-relaxed text-muted-foreground">
          After the file is on your phone, open{' '}
          <span className="text-foreground">Downloads</span> or the Files app and tap the APK to
          install it. No Wi-Fi connection between the phone and PC is needed.
        </p>
      </Card>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card size="sm" className="gap-2 p-5 ring-border">
          <Badge variant="secondary" className="w-fit font-mono text-xs">
            01
          </Badge>
          <h2 className="mt-1 text-base font-semibold text-foreground">Move APK to phone</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Download the <span className="font-mono text-xs text-foreground/90">.apk</span> to your
            computer, then transfer it by USB, Google Drive or cloud storage, or email using the
            steps above.
          </p>
        </Card>

        <Card size="sm" className="gap-2 p-5 ring-border">
          <Badge variant="secondary" className="w-fit font-mono text-xs">
            02
          </Badge>
          <h2 className="mt-1 text-base font-semibold text-foreground">Allow source</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Tap the downloaded file. When prompted, open Settings and enable{' '}
            <span className="text-foreground">Allow from this source</span>.
          </p>
        </Card>

        <Card size="sm" className="gap-2 p-5 ring-border">
          <Badge variant="secondary" className="w-fit font-mono text-xs">
            03
          </Badge>
          <h2 className="mt-1 text-base font-semibold text-foreground">Confirm install</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            If Play Protect prompts, choose <span className="text-foreground">More details</span>{' '}
            then <span className="text-foreground">Install anyway</span> to launch your app.
          </p>
        </Card>
      </div>

      <Separator className="my-6" />

      <Card className="gap-3 p-5 sm:p-6">
        <h2 className="text-base font-semibold text-foreground">Install over USB with ADB</h2>
        <p className="text-sm text-muted-foreground">
          With USB debugging enabled on your phone and Android Platform Tools installed:
        </p>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-4 py-3 text-foreground">
          <code className="overflow-x-auto text-xs">{adbCommand}</code>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={copyCommand}
            className="h-8 shrink-0 gap-1.5 px-2.5 text-xs"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </Card>
    </main>
  );
}
