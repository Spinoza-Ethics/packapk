import { useMemo, useState } from 'react';
import { Download, ExternalLink, Package, Search, Trash2 } from 'lucide-react';
import { formatBytes, type BuildMeta } from '../types';

interface BuildsViewProps {
  builds: BuildMeta[];
  loading: boolean;
  onOpenBuild: (id: string) => void;
  onDeleteBuild: (id: string) => void;
  onNewBuild: () => void;
}

export function BuildsView({
  builds,
  loading,
  onOpenBuild,
  onDeleteBuild,
  onNewBuild,
}: BuildsViewProps) {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return builds;
    return builds.filter(
      (b) =>
        b.appName.toLowerCase().includes(q) ||
        b.packageName.toLowerCase().includes(q) ||
        b.fileName.toLowerCase().includes(q),
    );
  }, [builds, query]);

  return (
    <div className="mx-auto w-full max-w-[1160px] px-6 py-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Built APKs</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Recent signed packages ready to download or re-open on your phone.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {builds.length > 0 && (
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search builds..."
                className="h-10 w-56 rounded-xl border border-white/[0.08] bg-[#131316] pr-3 pl-9 text-sm text-white outline-none transition-colors placeholder:text-zinc-500 focus:border-white/30"
              />
            </div>
          )}
          <button
            type="button"
            onClick={onNewBuild}
            className="whitespace-nowrap shrink-0 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
          >
            New build
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-[22px] border border-white/[0.07] bg-[#131316]">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="flex h-16 items-center gap-4 border-b border-white/[0.05] px-5 last:border-b-0"
            >
              <div className="h-9 w-9 animate-pulse rounded-xl bg-white/[0.06]" />
              <div className="h-4 w-40 animate-pulse rounded bg-white/[0.06]" />
              <div className="ml-auto h-4 w-24 animate-pulse rounded bg-white/[0.06]" />
            </div>
          ))}
        </div>
      ) : builds.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[22px] border border-white/[0.07] bg-[#131316] px-6 py-16 text-center">
          <Package className="h-8 w-8 text-zinc-500" />
          <h2 className="mt-4 text-base font-semibold text-white">No APKs built yet</h2>
          <p className="mt-1 max-w-sm text-sm text-zinc-400">
            Upload a React, Vite, TypeScript, or HTML project to create your first installable Android app.
          </p>
          <button
            type="button"
            onClick={onNewBuild}
            className="mt-5 whitespace-nowrap shrink-0 rounded-xl bg-white px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
          >
            Build your first APK
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-[22px] border border-white/[0.07] bg-[#131316] px-6 py-12 text-center text-sm text-zinc-400">
          No builds match "{query}".
        </div>
      ) : (
        <div className="overflow-x-auto rounded-[22px] border border-white/[0.07] bg-[#131316]">
          <table className="w-full min-w-[720px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/[0.06] text-xs font-medium text-zinc-500">
                <th className="px-5 py-3.5">Application</th>
                <th className="px-4 py-3.5">Package ID</th>
                <th className="px-4 py-3.5">Version</th>
                <th className="px-4 py-3.5 text-right">Size</th>
                <th className="px-4 py-3.5">Created</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((build) => (
                <tr
                  key={build.id}
                  className="border-b border-white/[0.05] transition-colors last:border-b-0 hover:bg-white/[0.03]"
                >
                  <td className="px-5 py-3.5">
                    <div className="flex items-center gap-3">
                      <img
                        src={build.iconPreviewDataUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-white/10"
                      />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-white">{build.appName}</div>
                        <div className="truncate text-xs text-zinc-500">{build.detectedType}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3.5 font-mono text-xs text-zinc-400">
                    {build.packageName}
                  </td>
                  <td className="px-4 py-3.5 font-mono text-xs text-zinc-300">
                    {build.versionName} ({build.versionCode})
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs text-zinc-200">
                    {formatBytes(build.sizeBytes)}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-zinc-500 tabular-nums">
                    {new Date(build.createdAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </td>
                  <td className="px-5 py-3.5">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenBuild(build.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.08] bg-[#1c1c21] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#27272e] hover:text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open
                      </button>
                      <a
                        href={`/api/builds/${build.id}/download`}
                        className="inline-flex h-8 items-center gap-1 rounded-lg bg-white px-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200"
                      >
                        <Download className="h-3.5 w-3.5" />
                        APK
                      </a>
                      <button
                        type="button"
                        onClick={() => onDeleteBuild(build.id)}
                        aria-label={`Delete ${build.appName}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-rose-500/15 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
