import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileArchive,
  ShieldCheck,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Separator } from '@/components/ui/separator';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { TransferCards } from '../TransferCards';
import { formatBytes, type BuildResponse } from '../../types';

interface BuildResultViewProps {
  result: BuildResponse;
  copiedKey: string | null;
  showContents: boolean;
  onToggleContents: () => void;
  onCopy: (key: string, value: string) => void;
  onEditRebuild: () => void;
  onOpenGuide: () => void;
}

export function BuildResultView({
  result,
  copiedKey,
  showContents,
  onToggleContents,
  onCopy,
  onEditRebuild,
  onOpenGuide,
}: BuildResultViewProps) {
  const { build } = result;

  return (
    <section className="space-y-5" aria-label="Build result">
      <Card>
        <CardContent className="space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <img
                src={build.iconPreviewDataUrl}
                alt={`${build.appName} icon`}
                referrerPolicy="no-referrer"
                className="h-14 w-14 shrink-0 rounded-xl object-cover ring-1 ring-border"
              />
              <div className="min-w-0">
                <Badge
                  variant="outline"
                  className="border-success/30 bg-success/10 text-success"
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                  Signed and ready
                </Badge>
                <h2
                  className="mt-1 truncate text-2xl font-semibold tracking-tight text-foreground"
                  title={build.appName}
                >
                  {build.appName}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="font-mono break-all">{build.fileName}</span>
                  <span aria-hidden="true">·</span>
                  <span>Android {(build.minSdkVersion - 17).toFixed(0)}+</span>
                </div>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onEditRebuild}
              className="shrink-0 gap-1.5"
            >
              <ArrowLeft aria-hidden="true" />
              Edit &amp; rebuild
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Card size="sm" className="gap-1 bg-muted/40 p-4 ring-border">
              <span className="text-xs font-medium text-muted-foreground">Package size</span>
              <span className="font-mono text-2xl font-semibold text-foreground">
                {formatBytes(build.sizeBytes)}
              </span>
            </Card>
            <Card size="sm" className="gap-1 bg-muted/40 p-4 ring-border">
              <span className="text-xs font-medium text-muted-foreground">Entries packed</span>
              <span className="font-mono text-2xl font-semibold text-foreground">
                {build.entryCount}
              </span>
            </Card>
            <Card size="sm" className="gap-1 bg-muted/40 p-4 ring-border">
              <span className="text-xs font-medium text-muted-foreground">Compile time</span>
              <span className="font-mono text-2xl font-semibold text-foreground">
                {(build.durationMs / 1000).toFixed(2)}s
              </span>
            </Card>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button asChild className="h-11 gap-2 px-5 text-sm font-semibold">
              <a href={result.downloadPath} download={build.fileName}>
                <Download aria-hidden="true" />
                Download APK
              </a>
            </Button>
            <Button asChild variant="outline" className="h-11 gap-2 px-4 text-sm font-medium">
              <a href={result.sourceDownloadPath} download={build.sourceFileName}>
                <FileArchive aria-hidden="true" />
                Android source (.zip)
              </a>
            </Button>
          </div>

          <Separator />

          <div>
            <h3 className="text-sm font-semibold text-foreground">Move the APK to your phone</h3>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              Download the APK to this computer. Then move the file to your phone using any one of
              these:
            </p>
            <div className="mt-4">
              <TransferCards />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              On your phone, open{' '}
              <span className="font-medium text-foreground">Downloads</span> (or the Files app) and
              tap the APK. If Android asks, turn on{' '}
              <span className="font-medium text-foreground">Allow from this source</span> for that
              app, then tap <span className="font-medium text-foreground">Install</span>.
            </p>
          </div>

          <Separator />

          <div>
            <dl className="divide-y divide-border text-sm">
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted-foreground">Package ID</dt>
                <dd className="min-w-0 break-all text-right font-mono text-xs text-foreground">
                  {build.packageName}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted-foreground">Version</dt>
                <dd className="font-mono text-xs text-foreground">
                  {build.versionName} (code {build.versionCode})
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted-foreground">Signing</dt>
                <dd className="text-xs font-medium text-foreground">{build.signingScheme}</dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="text-muted-foreground">Target SDK</dt>
                <dd className="font-mono text-xs text-foreground">
                  API {build.targetSdkVersion} (min {build.minSdkVersion})
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-muted-foreground">SHA-256</dt>
                <dd className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-mono text-xs text-foreground/90">
                    {build.sha256}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onCopy('sha', build.sha256)}
                    aria-label="Copy SHA-256 checksum"
                    className="h-7 shrink-0 gap-1 px-2 text-xs"
                  >
                    {copiedKey === 'sha' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                        Copied
                      </>
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </Button>
                </dd>
              </div>
            </dl>

            <Alert className="mt-4 border-primary/25 bg-primary/5">
              <ShieldCheck className="text-primary" aria-hidden="true" />
              <AlertTitle className="text-sm">Play Protect note</AlertTitle>
              <AlertDescription className="text-xs leading-relaxed">
                Play Protect prompts on all non-Play Store APKs. Tap{' '}
                <span className="font-medium text-foreground">More details → Install anyway</span> on
                your phone, or read the installer guide to learn why.{' '}
                <Button
                  type="button"
                  variant="link"
                  onClick={onOpenGuide}
                  className="h-auto p-0 text-xs font-medium"
                >
                  Open the Install guide
                </Button>
              </AlertDescription>
            </Alert>
          </div>

          {build.warnings.length > 0 && (
            <Alert className="border-warning/40 bg-warning/10 text-warning">
              <AlertTitle className="text-sm">Warnings</AlertTitle>
              <AlertDescription className="space-y-1 text-xs text-warning">
                {build.warnings.map((warning, index) => (
                  <p key={index}>{warning}</p>
                ))}
              </AlertDescription>
            </Alert>
          )}

          <Separator />

          <Collapsible open={showContents} onOpenChange={() => onToggleContents()}>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                className="h-9 w-full justify-between px-0 text-sm font-medium"
                aria-expanded={showContents}
              >
                <span>Package contents ({build.entryCount} entries)</span>
                {showContents ? (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                )}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-3 overflow-x-auto rounded-lg border border-border">
                <Table className="min-w-[520px] text-xs">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="h-9 text-xs">Entry</TableHead>
                      <TableHead className="h-9 text-xs">Method</TableHead>
                      <TableHead className="h-9 text-right text-xs">Size</TableHead>
                      <TableHead className="h-9 text-right text-xs">Packed</TableHead>
                      <TableHead className="h-9 text-right text-xs">Align</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {build.entries.map((entry) => (
                      <TableRow key={entry.name} className="hover:bg-muted/40">
                        <TableCell className="py-2 font-mono text-foreground">
                          {entry.name}
                        </TableCell>
                        <TableCell className="py-2 font-mono text-muted-foreground">
                          {entry.method}
                        </TableCell>
                        <TableCell className="py-2 text-right font-mono text-foreground/90">
                          {formatBytes(entry.uncompressedSize)}
                        </TableCell>
                        <TableCell className="py-2 text-right font-mono text-foreground/90">
                          {formatBytes(entry.compressedSize)}
                        </TableCell>
                        <TableCell className="py-2 text-right font-mono text-muted-foreground">
                          {entry.aligned4 ? '4B' : '1B'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </CardContent>
      </Card>
    </section>
  );
}
