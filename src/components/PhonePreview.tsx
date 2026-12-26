import { useEffect, useRef, useState } from 'react';
import { BatteryFull, Maximize2, Signal, Wifi } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getInitials, isLightHex } from '../types';

interface PhonePreviewProps {
  appName: string;
  themeColor: string;
  backgroundColor: string;
  fullscreen: boolean;
  iconDataUrl: string | null;
  previewSrcUrl: string | null;
  previewSrcDoc: string | null;
  orientation: 'unspecified' | 'portrait' | 'landscape';
}

export function PhonePreview({
  appName,
  themeColor,
  backgroundColor,
  fullscreen,
  iconDataUrl,
  previewSrcUrl,
  previewSrcDoc,
  orientation,
}: PhonePreviewProps) {
  const hasLivePreview = Boolean(previewSrcDoc || previewSrcUrl);
  const [mode, setMode] = useState<'home' | 'app'>(hasLivePreview ? 'app' : 'home');
  const [expanded, setExpanded] = useState(false);
  const expandButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (previewSrcDoc || previewSrcUrl) {
      setMode('app');
    } else {
      setMode('home');
      setExpanded(false);
    }
  }, [previewSrcDoc, previewSrcUrl]);

  const effectiveMode = mode === 'app' && !hasLivePreview ? 'home' : mode;
  const displayName = appName.trim() || 'My App';
  const statusIsLight = isLightHex(themeColor);
  const initials = getInitials(displayName);
  const iconTextClass = isLightHex(themeColor) ? 'text-zinc-950' : 'text-white';

  const renderPreviewFrame = (extraClass = '') => {
    if (previewSrcDoc) {
      return (
        <iframe
          title={`${displayName} preview`}
          srcDoc={previewSrcDoc}
          sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock"
          className={`h-full w-full border-0 bg-background ${extraClass}`}
        />
      );
    }
    return (
      <iframe
        title={`${displayName} preview`}
        src={previewSrcUrl || ''}
        sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock"
        className={`h-full w-full border-0 bg-background ${extraClass}`}
      />
    );
  };

  return (
    <div className="flex flex-col items-center">
      <div className="mb-4 flex w-full items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground">Device preview</span>
        <div className="flex items-center gap-1.5">
          <Tabs value={effectiveMode} onValueChange={(value) => setMode(value as 'home' | 'app')}>
            <TabsList className="h-7 rounded-lg p-0.5">
              <TabsTrigger
                value="home"
                className="h-6 px-2.5 text-xs shadow-sm data-[state=active]:bg-background data-[state=active]:text-foreground"
              >
                Home
              </TabsTrigger>
              <TabsTrigger
                value="app"
                disabled={!hasLivePreview}
                className="h-6 px-2.5 text-xs shadow-sm data-[state=active]:bg-background data-[state=active]:text-foreground"
              >
                Live app
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {hasLivePreview && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  ref={expandButtonRef}
                  type="button"
                  variant="outline"
                  size="icon-sm"
                  onClick={() => setExpanded(true)}
                  aria-label="Open larger preview"
                >
                  <Maximize2 aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Open larger preview</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>

      <div className="w-[276px] rounded-[38px] border-[5px] border-foreground/15 bg-background p-1 shadow-2xl">
        <div
          className={`relative flex h-[520px] flex-col overflow-hidden rounded-[30px] ${
            effectiveMode === 'home'
              ? 'bg-gradient-to-b from-muted via-card to-background'
              : 'bg-background'
          }`}
          style={effectiveMode === 'app' ? { backgroundColor } : undefined}
        >
          {!fullscreen && (
            <div
              className={`flex h-8 shrink-0 items-center justify-between px-5 text-[11px] font-medium ${
                effectiveMode === 'app'
                  ? statusIsLight
                    ? 'text-zinc-950'
                    : 'text-white'
                  : 'text-foreground'
              }`}
              style={{
                backgroundColor: effectiveMode === 'app' ? themeColor : 'transparent',
              }}
            >
              <span className="tabular-nums">9:41</span>
              <span className="h-3.5 w-14 rounded-full bg-foreground/80" aria-hidden="true" />
              <div className="flex items-center gap-1">
                <Signal className="h-3 w-3" aria-hidden="true" />
                <Wifi className="h-3 w-3" aria-hidden="true" />
                <BatteryFull className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
            </div>
          )}

          {effectiveMode === 'home' ? (
            <div className="flex flex-1 flex-col justify-between px-5 pt-10 pb-5">
              <div className="grid grid-cols-3 gap-x-4 gap-y-7">
                <div className="flex flex-col items-center gap-1.5">
                  {iconDataUrl ? (
                    <img
                      src={iconDataUrl}
                      alt={`${displayName} launcher icon`}
                      referrerPolicy="no-referrer"
                      className="h-14 w-14 rounded-2xl object-cover ring-1 ring-foreground/10"
                    />
                  ) : (
                    <div
                      className={`flex h-14 w-14 items-center justify-center rounded-2xl text-base font-bold tracking-tight ring-1 ring-foreground/10 ${iconTextClass}`}
                      style={{ backgroundColor: themeColor }}
                    >
                      {initials}
                    </div>
                  )}
                  <span className="w-16 truncate text-center text-[11px] font-medium text-foreground">
                    {displayName}
                  </span>
                </div>

                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex flex-col items-center gap-1.5 opacity-60">
                    <div className="h-14 w-14 rounded-2xl bg-foreground/10" />
                    <div className="h-2 w-10 rounded-full bg-foreground/10" />
                  </div>
                ))}
              </div>

              <div className="space-y-4">
                <div className="flex justify-center gap-4 opacity-60">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-11 w-11 rounded-xl bg-foreground/10" />
                  ))}
                </div>
                <div className="mx-auto h-1 w-24 rounded-full bg-foreground/30" />
              </div>
            </div>
          ) : (
            <div className="relative flex flex-1 flex-col overflow-hidden bg-background">
              {renderPreviewFrame()}
              <div className="pointer-events-none flex h-4 shrink-0 items-center justify-center bg-foreground/10">
                <span className="h-1 w-20 rounded-full bg-foreground/40" />
              </div>
            </div>
          )}
        </div>
      </div>

      <p className="mt-3 text-center text-xs text-muted-foreground">
        {orientation === 'unspecified'
          ? 'Auto-rotate enabled'
          : orientation === 'portrait'
            ? 'Locked to portrait'
            : 'Locked to landscape'}
        <span aria-hidden="true"> · </span>
        {fullscreen ? 'Fullscreen' : 'Standard bar'}
      </p>

      <Dialog
        open={expanded && hasLivePreview}
        onOpenChange={(open) => setExpanded(open)}
      >
        <DialogContent
          className="flex h-[min(86vh,760px)] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[440px]"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            expandButtonRef.current?.focus();
          }}
        >
          <DialogHeader className="flex h-12 shrink-0 flex-row items-center border-b border-border px-4 pr-12">
            <DialogTitle className="truncate text-sm font-semibold">{displayName}</DialogTitle>
            <DialogDescription className="sr-only">
              Live app preview. Press Escape to close.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 bg-background">{renderPreviewFrame()}</div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
