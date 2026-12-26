import { AlertCircle, Check, CheckCircle2, Circle, Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import type { BuildStage } from '../../types';
import type { ReadinessCheck } from '@/lib/buildReadiness';

const STAGE_ORDER: BuildStage[] = [
  'upload',
  'inspect',
  'dependencies',
  'bundle',
  'css',
  'package',
  'sign',
];

export const STAGE_PROGRESS: Record<BuildStage, { pct: number; label: string }> = {
  upload: { pct: 6, label: 'Uploading project' },
  inspect: { pct: 12, label: 'Inspecting project files' },
  dependencies: { pct: 30, label: 'Installing npm packages' },
  bundle: { pct: 60, label: 'Bundling web application' },
  css: { pct: 70, label: 'Compiling styles' },
  package: { pct: 82, label: 'Compiling manifest, resources, and DEX' },
  sign: { pct: 94, label: 'Signing APK (v1 + v2)' },
};

interface BuildCardProps {
  checks: ReadinessCheck[];
  canBuild: boolean;
  building: boolean;
  buildStage: { stage: BuildStage; message: string };
  onBuild: () => void;
  onFocusTarget: (targetId: string) => void;
}

export function BuildCard({
  checks,
  canBuild,
  building,
  buildStage,
  onBuild,
  onFocusTarget,
}: BuildCardProps) {
  const blockers = checks.filter((check) => !check.ok);
  const currentIndex = STAGE_ORDER.indexOf(buildStage.stage);
  const currentLabel = buildStage.message || STAGE_PROGRESS[buildStage.stage].label;
  const pct = STAGE_PROGRESS[buildStage.stage].pct;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-2.5">
          <span
            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-xs font-semibold text-primary"
            aria-hidden="true"
          >
            3
          </span>
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold leading-snug text-foreground">
              Build
            </h2>
            <CardDescription>
              Create a signed Android package ready to download.
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {building ? (
          <div className="space-y-4" aria-live="polite">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="font-medium text-foreground">{currentLabel}</span>
                <span className="font-mono text-muted-foreground">{pct}%</span>
              </div>
              <Progress value={pct} className="h-2" />
            </div>

            <ol className="space-y-2">
              {STAGE_ORDER.map((stage, index) => {
                const done = index < currentIndex;
                const active = index === currentIndex;
                return (
                  <li
                    key={stage}
                    className={`flex items-center gap-2 text-xs ${
                      active
                        ? 'font-medium text-foreground'
                        : done
                          ? 'text-foreground/80'
                          : 'text-muted-foreground'
                    }`}
                    aria-current={active ? 'step' : undefined}
                  >
                    {done ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
                    ) : active ? (
                      <Loader2
                        className="h-3.5 w-3.5 shrink-0 text-primary motion-safe:animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Circle className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
                    )}
                    <span>{STAGE_PROGRESS[stage].label}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <>
            {blockers.length > 0 ? (
              <ul className="space-y-2">
                {blockers.map((check) => (
                  <li key={check.key}>
                    <button
                      type="button"
                      onClick={() => onFocusTarget(check.targetId)}
                      className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0 text-warning"
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-foreground">
                          {check.label}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                          {check.hint}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-sm font-medium text-success">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Ready to build
              </p>
            )}

            <Button
              type="button"
              disabled={!canBuild}
              onClick={onBuild}
              className="h-11 w-full gap-2 text-sm font-semibold"
            >
              <Download aria-hidden="true" />
              Build installable APK
            </Button>

            {!canBuild && (
              <p className="text-center text-xs text-muted-foreground">
                Fix the items above to enable building.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
