import { useMemo, useState } from 'react';
import { Download, ExternalLink, Loader2, Package, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatBytes, type BuildMeta } from '../types';

interface BuildsViewProps {
  builds: BuildMeta[];
  loading: boolean;
  onOpenBuild: (id: string) => void;
  onDeleteBuild: (id: string) => Promise<boolean>;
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
  const [pendingDelete, setPendingDelete] = useState<BuildMeta | null>(null);
  const [deleting, setDeleting] = useState(false);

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

  const confirmDelete = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!pendingDelete) return;
    const target = pendingDelete;
    setDeleting(true);
    const ok = await onDeleteBuild(target.id);
    setDeleting(false);
    if (ok) {
      toast.success(`Deleted ${target.appName}`);
      setPendingDelete(null);
    } else {
      toast.error(`Could not delete ${target.appName}. Please try again.`);
    }
  };

  return (
    <main className="mx-auto w-full max-w-[1160px] px-4 py-10 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
            Built APKs
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Recent signed packages ready to download.
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center gap-3 sm:w-auto">
          {builds.length > 0 && (
            <div className="relative min-w-0 flex-1 sm:flex-none">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search builds..."
                aria-label="Search builds"
                className="h-10 w-full pr-3 pl-9 text-sm sm:w-60"
              />
            </div>
          )}
          <Button
            type="button"
            onClick={onNewBuild}
            className="h-10 shrink-0 px-4 text-sm font-semibold"
          >
            New build
          </Button>
        </div>
      </div>

      {loading ? (
        <Card className="gap-0 py-0">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="flex h-16 items-center gap-4 border-b border-border px-5 last:border-b-0"
            >
              <Skeleton className="h-9 w-9 shrink-0 rounded-lg" />
              <Skeleton className="h-4 w-40" />
              <Skeleton className="ml-auto h-4 w-24" />
            </div>
          ))}
        </Card>
      ) : builds.length === 0 ? (
        <Card className="items-center gap-2 px-6 py-16 text-center">
          <Package className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <h2 className="mt-2 text-base font-semibold text-foreground">No APKs built yet</h2>
          <p className="max-w-sm text-sm text-muted-foreground">
            Upload a React, Vite, TypeScript, or HTML project to create your first installable
            Android app.
          </p>
          <Button
            type="button"
            onClick={onNewBuild}
            className="mt-3 h-10 px-4 text-sm font-semibold"
          >
            Build your first APK
          </Button>
        </Card>
      ) : filtered.length === 0 ? (
        <Card className="items-center gap-3 px-6 py-12 text-center text-sm text-muted-foreground">
          <p>
            No builds match &ldquo;{query}&rdquo;.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setQuery('')}
            className="h-8 px-3 text-xs"
          >
            Clear search
          </Button>
        </Card>
      ) : (
        <Card className="gap-0 overflow-hidden py-0">
          <Table className="min-w-[760px] text-sm">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="px-5 py-3.5 text-xs">Application</TableHead>
                <TableHead className="px-4 py-3.5 text-xs">Package ID</TableHead>
                <TableHead className="px-4 py-3.5 text-xs">Version</TableHead>
                <TableHead className="px-4 py-3.5 text-right text-xs">Size</TableHead>
                <TableHead className="px-4 py-3.5 text-xs">Created</TableHead>
                <TableHead className="px-5 py-3.5 text-right text-xs">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((build) => (
                <TableRow key={build.id}>
                  <TableCell className="px-5 py-3.5">
                    <div className="flex items-center gap-3">
                      <img
                        src={build.iconPreviewDataUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-border"
                      />
                      <div className="min-w-0 max-w-[220px]">
                        <div className="truncate font-medium text-foreground" title={build.appName}>
                          {build.appName}
                        </div>
                        <div className="truncate text-xs text-muted-foreground">
                          <Badge variant="secondary" className="h-4 px-1.5 text-[0.65rem]">
                            {build.detectedType}
                          </Badge>
                        </div>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3.5 font-mono text-xs text-muted-foreground">
                    {build.packageName}
                  </TableCell>
                  <TableCell className="px-4 py-3.5 font-mono text-xs text-foreground/90">
                    {build.versionName} ({build.versionCode})
                  </TableCell>
                  <TableCell className="px-4 py-3.5 text-right font-mono text-xs text-foreground/90">
                    {formatBytes(build.sizeBytes)}
                  </TableCell>
                  <TableCell className="px-4 py-3.5 text-xs text-muted-foreground tabular-nums">
                    {new Date(build.createdAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </TableCell>
                  <TableCell className="px-5 py-3.5">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenBuild(build.id)}
                        className="h-8 gap-1 px-2.5 text-xs"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Open
                      </Button>
                      <Button asChild size="sm" className="h-8 gap-1 px-2.5 text-xs">
                        <a href={`/api/builds/${build.id}/download`}>
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          APK
                        </a>
                      </Button>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => setPendingDelete(build)}
                            aria-label={`Delete ${build.appName}`}
                            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Delete</TooltipContent>
                      </Tooltip>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {pendingDelete?.appName}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes {pendingDelete?.fileName} and its source download from this computer. It
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={confirmDelete}
            >
              {deleting && (
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" aria-hidden="true" />
              )}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
