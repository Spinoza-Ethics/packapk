import { AlertCircle, ChevronDown, ChevronRight } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import type { ApiError } from '../types';

interface ErrorAlertProps {
  message: string;
  info: ApiError | null;
  showDetails: boolean;
  onToggleDetails: () => void;
}

export function ErrorAlert({ message, info, showDetails, onToggleDetails }: ErrorAlertProps) {
  return (
    <Alert
      variant="destructive"
      className="mb-6 border-destructive/30 bg-destructive/5 py-3"
    >
      <AlertCircle aria-hidden="true" />
      <AlertTitle className="flex flex-wrap items-center gap-2 text-sm">
        <span>{message}</span>
        {info?.stage && (
          <Badge variant="outline" className="font-mono text-[0.65rem]">
            {info.stage}
            {info.code ? ` · ${info.code}` : ''}
          </Badge>
        )}
      </AlertTitle>
      {info?.hint && info.hint !== 'UPLOAD_EXPIRED' && (
        <AlertDescription className="col-start-2 text-xs">{info.hint}</AlertDescription>
      )}
      {info?.details && info.details.length > 0 && (
        <AlertDescription className="col-start-2 text-xs">
          <button
            type="button"
            onClick={onToggleDetails}
            aria-expanded={showDetails}
            className="inline-flex items-center gap-1 font-medium text-destructive underline-offset-4 hover:underline"
          >
            {showDetails ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {showDetails ? 'Hide details' : 'Show details'}
          </button>
          {showDetails && (
            <pre className="mt-2 max-h-72 overflow-auto break-words whitespace-pre-wrap rounded-lg bg-card p-3 font-mono text-[11px] leading-relaxed text-foreground ring-1 ring-border">
              {info.details.join('\n')}
            </pre>
          )}
        </AlertDescription>
      )}
    </Alert>
  );
}
