import { useRef } from 'react';
import { ChevronDown, ChevronRight, FileArchive, FolderOpen, Loader2, Upload } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { formatBytes, type ProjectInspection } from '../../types';
import { fromFileList, type PickedFile } from '../../upload';

interface UploadCardProps {
  disabled: boolean;
  inspecting: boolean;
  inspectingLabel: string;
  isDragging: boolean;
  inspection: ProjectInspection | null;
  showFilesList: boolean;
  onFilesSelected: (picked: PickedFile[]) => void;
  onDragStateChange: (dragging: boolean) => void;
  onDrop: (e: React.DragEvent) => void;
  onToggleFilesList: () => void;
  onReset: () => void;
}

export function UploadCard({
  disabled,
  inspecting,
  inspectingLabel,
  isDragging,
  inspection,
  showFilesList,
  onFilesSelected,
  onDragStateChange,
  onDrop,
  onToggleFilesList,
  onReset,
}: UploadCardProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const locked = disabled || inspecting;

  return (
    <Card id="upload-section">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span
              className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-xs font-semibold text-primary"
              aria-hidden="true"
            >
              1
            </span>
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold leading-snug text-foreground">
                Project
              </h2>
              <CardDescription>
                Add the web project you want to turn into an app.
              </CardDescription>
            </div>
          </div>
          {inspection && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onReset}
              disabled={disabled}
            >
              Change project
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".zip,.html,.htm,.tsx,.jsx,.ts,.js,.css,.json,.svg,.png,.jpg,.jpeg,.webp"
          className="hidden"
          disabled={disabled}
          onChange={(e) => {
            if (e.target.files) onFilesSelected(fromFileList(e.target.files));
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden"
          disabled={disabled}
          onChange={(e) => {
            if (e.target.files) onFilesSelected(fromFileList(e.target.files));
            e.target.value = '';
          }}
        />

        {!inspection ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!locked) onDragStateChange(true);
            }}
            onDragLeave={() => onDragStateChange(false)}
            onDrop={onDrop}
            className={`rounded-xl border border-dashed transition-colors ${
              isDragging
                ? 'border-primary bg-accent'
                : 'border-border bg-muted/30 hover:border-primary/50'
            }`}
          >
            <button
              type="button"
              disabled={locked}
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full flex-col items-center rounded-xl px-6 pt-9 pb-5 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
            >
              {inspecting ? (
                <Loader2 className="h-7 w-7 text-primary motion-safe:animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-7 w-7 text-muted-foreground" aria-hidden="true" />
              )}
              <span className="mt-3 text-sm font-medium text-foreground">
                {inspecting ? inspectingLabel : 'Drop your .zip, folder, or files here'}
              </span>
              <span className="mt-1 text-xs text-muted-foreground">
                Supports React, Vite, TypeScript, Tailwind, dist/ builds, and single HTML files
              </span>
            </button>
            <div className="flex flex-wrap items-center justify-center gap-2.5 px-6 pb-8">
              <Button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={locked}
                className="h-10 gap-2 px-4 text-sm"
              >
                <FileArchive aria-hidden="true" />
                Choose zip or files
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => folderInputRef.current?.click()}
                disabled={locked}
                className="h-10 gap-2 px-4 text-sm"
              >
                <FolderOpen aria-hidden="true" />
                Choose folder
              </Button>
            </div>
          </div>
        ) : (
          <Collapsible
            open={showFilesList}
            onOpenChange={() => onToggleFilesList()}
            className="space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-4 py-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                <Badge variant="secondary">{inspection.detectedType}</Badge>
                <span className="font-mono text-xs break-all text-foreground">
                  {inspection.entryFile}
                </span>
                <span aria-hidden="true" className="text-muted-foreground">
                  ·
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {inspection.fileCount} {inspection.fileCount === 1 ? 'file' : 'files'}
                </span>
                <span aria-hidden="true" className="text-muted-foreground">
                  ·
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {formatBytes(inspection.totalBytes)}
                </span>
              </div>

              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="h-8 gap-1 text-xs">
                  {showFilesList ? 'Hide files' : 'View files'}
                  {showFilesList ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </Button>
              </CollapsibleTrigger>
            </div>
            <CollapsibleContent>
              <div className="max-h-48 max-w-full overflow-x-auto overflow-y-auto rounded-lg border border-border bg-background p-2">
                {inspection.filePreview.map((file) => (
                  <div
                    key={file.path}
                    className="flex items-center justify-between gap-4 py-1 text-xs"
                  >
                    <span className="truncate font-mono text-foreground/90">{file.path}</span>
                    <span className="shrink-0 font-mono text-muted-foreground">
                      {formatBytes(file.size)}
                    </span>
                  </div>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </CardContent>
    </Card>
  );
}
