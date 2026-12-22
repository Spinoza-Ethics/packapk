import { useEffect, useState } from 'react';
import { BatteryFull, Maximize2, Signal, Wifi, X } from 'lucide-react';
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
          className={`h-full w-full border-0 bg-black ${extraClass}`}
        />
      );
    }
    return (
      <iframe
        title={`${displayName} preview`}
        src={previewSrcUrl || ''}
        sandbox="allow-scripts allow-forms allow-modals allow-pointer-lock"
        className={`h-full w-full border-0 bg-black ${extraClass}`}
      />
    );
  };

  return (
    <div className="flex flex-col items-center">
      <div className="mb-4 flex w-full items-center justify-between gap-2">
        <span className="text-sm font-semibold text-white">Device preview</span>
        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-0.5 rounded-xl bg-[#1c1c21] p-0.5">
            <button
              type="button"
              onClick={() => setMode('home')}
              className={`whitespace-nowrap shrink-0 rounded-[9px] px-2.5 py-1 text-xs font-medium transition-colors ${
                effectiveMode === 'home'
                  ? 'bg-white text-zinc-950'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              disabled={!hasLivePreview}
              onClick={() => setMode('app')}
              className={`whitespace-nowrap shrink-0 rounded-[9px] px-2.5 py-1 text-xs font-medium transition-colors ${
                effectiveMode === 'app'
                  ? 'bg-white text-zinc-950'
                  : hasLivePreview
                  ? 'text-zinc-400 hover:text-white'
                  : 'cursor-not-allowed text-zinc-600'
              }`}
            >
              Live app
            </button>
          </div>
          {hasLivePreview && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              title="Open larger preview"
              aria-label="Open larger preview"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1c1c21] text-zinc-300 transition-colors hover:bg-[#27272e] hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Sleek Titanium-Bezel Obsidian Phone Frame */}
      <div className="w-[276px] rounded-[38px] border-[5px] border-[#2c2c32] bg-[#09090b] p-1 shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
        <div
          className="relative flex h-[520px] flex-col overflow-hidden rounded-[30px]"
          style={{
            backgroundColor: effectiveMode === 'app' ? backgroundColor : '#09090b',
          }}
        >
          {/* Status Bar */}
          {!fullscreen && (
            <div
              className={`flex h-8 shrink-0 items-center justify-between px-5 text-[11px] font-medium ${
                effectiveMode === 'app'
                  ? statusIsLight
                    ? 'text-zinc-950'
                    : 'text-white'
                  : 'text-zinc-200'
              }`}
              style={{
                backgroundColor: effectiveMode === 'app' ? themeColor : 'transparent',
              }}
            >
              <span className="tabular-nums">9:41</span>
              <span className="h-3.5 w-14 rounded-full bg-black/90" aria-hidden="true" />
              <div className="flex items-center gap-1">
                <Signal className="h-3 w-3" />
                <Wifi className="h-3 w-3" />
                <BatteryFull className="h-3.5 w-3.5" />
              </div>
            </div>
          )}

          {effectiveMode === 'home' ? (
            <div className="flex flex-1 flex-col justify-between bg-gradient-to-b from-[#0b0b0e] via-[#101014] to-[#08080a] px-5 pt-10 pb-5">
              {/* Quiet Dark Home Screen Grid */}
              <div className="grid grid-cols-3 gap-x-4 gap-y-7">
                <div className="flex flex-col items-center gap-1.5">
                  {iconDataUrl ? (
                    <img
                      src={iconDataUrl}
                      alt={`${displayName} launcher icon`}
                      referrerPolicy="no-referrer"
                      className="h-14 w-14 rounded-[16px] object-cover ring-1 ring-white/10"
                    />
                  ) : (
                    <div
                      className={`flex h-14 w-14 items-center justify-center rounded-[16px] text-base font-bold tracking-tight ring-1 ring-white/10 ${iconTextClass}`}
                      style={{ backgroundColor: themeColor }}
                    >
                      {initials}
                    </div>
                  )}
                  <span className="w-16 truncate text-center text-[11px] font-medium text-zinc-100">
                    {displayName}
                  </span>
                </div>

                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex flex-col items-center gap-1.5 opacity-60">
                    <div className="h-14 w-14 rounded-[16px] bg-[#1a1a1f] ring-1 ring-white/[0.04]" />
                    <div className="h-2 w-10 rounded-full bg-[#1a1a1f]" />
                  </div>
                ))}
              </div>

              <div className="space-y-4">
                <div className="flex justify-center gap-4 opacity-60">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-11 w-11 rounded-[13px] bg-[#1a1a1f] ring-1 ring-white/[0.04]" />
                  ))}
                </div>
                <div className="mx-auto h-1 w-24 rounded-full bg-white/30" />
              </div>
            </div>
          ) : (
            <div className="relative flex flex-1 flex-col overflow-hidden bg-black">
              {renderPreviewFrame()}
              <div className="pointer-events-none flex h-4 shrink-0 items-center justify-center bg-black/25">
                <span className="h-1 w-20 rounded-full bg-white/35" />
              </div>
            </div>
          )}
        </div>
      </div>

      <p className="mt-3 text-center text-xs text-zinc-500">
        {orientation === 'unspecified'
          ? 'Auto-rotate enabled'
          : orientation === 'portrait'
          ? 'Locked to portrait'
          : 'Locked to landscape'}
        <span aria-hidden="true"> · </span>
        {fullscreen ? 'Fullscreen' : 'Standard bar'}
      </p>

      {/* Expandable Full Playable Preview Modal */}
      {expanded && hasLivePreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={`${displayName} live preview`}
        >
          <div className="flex h-[min(86vh,760px)] w-full max-w-[440px] flex-col overflow-hidden rounded-[26px] border border-white/[0.1] bg-[#111114] shadow-2xl">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
              <span className="truncate text-sm font-semibold text-white">{displayName}</span>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label="Close preview"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 bg-black">{renderPreviewFrame()}</div>
          </div>
        </div>
      )}
    </div>
  );
}
