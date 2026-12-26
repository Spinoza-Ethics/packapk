import { useCallback, useEffect, useState } from 'react';
import type { AppRoute } from '../types';

function parseHash(): AppRoute {
  const value = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  if (value === 'builds') return 'builds';
  if (value === 'guide') return 'guide';
  return 'builder';
}

export function useHashRoute(): [AppRoute, (route: AppRoute) => void] {
  const [route, setRoute] = useState<AppRoute>(() => parseHash());

  useEffect(() => {
    const onHashChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    const hash = next === 'builder' ? '#/' : `#/${next}`;
    if (window.location.hash !== hash) {
      window.location.hash = hash;
    }
    setRoute(next);
  }, []);

  return [route, navigate];
}
