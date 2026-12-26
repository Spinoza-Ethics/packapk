import { Boxes } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from './ThemeToggle';
import type { AppRoute } from '../types';
import type { Theme } from '@/lib/theme';

interface SiteHeaderProps {
  route: AppRoute;
  buildCount: number;
  showNewBuild: boolean;
  theme: Theme;
  onNavigate: (route: AppRoute) => void;
  onNewBuild: () => void;
  onToggleTheme: () => void;
}

const NAV_ITEMS: Array<{ route: AppRoute; label: string }> = [
  { route: 'builder', label: 'Builder' },
  { route: 'builds', label: 'Builds' },
  { route: 'guide', label: 'Install guide' },
];

export function SiteHeader({
  route,
  buildCount,
  showNewBuild,
  theme,
  onNavigate,
  onNewBuild,
  onToggleTheme,
}: SiteHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:h-14 sm:flex-nowrap sm:px-6 sm:py-0">
        <button
          type="button"
          onClick={() => onNavigate('builder')}
          className="flex shrink-0 items-center gap-2 rounded-lg text-left"
          aria-label="PackAPK home"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Boxes className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="font-display text-base font-semibold tracking-tight text-foreground">
            PackAPK
          </span>
        </button>

        <nav className="order-3 flex w-full items-center gap-1 sm:order-none sm:ml-3 sm:w-auto" aria-label="Main">
          {NAV_ITEMS.map((item) => {
            const active = route === item.route;
            return (
              <button
                key={item.route}
                type="button"
                onClick={() => onNavigate(item.route)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                {item.label}
                {item.route === 'builds' && buildCount > 0 && (
                  <Badge variant="secondary" className="h-4 px-1.5 text-[0.65rem]">
                    {buildCount}
                  </Badge>
                )}
              </button>
            );
          })}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          {showNewBuild && (
            <Button type="button" size="sm" onClick={onNewBuild} className="h-8 px-3">
              New build
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
