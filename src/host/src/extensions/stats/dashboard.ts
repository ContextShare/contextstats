'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useComponentEnabled } from '@/lib/use-component-settings';

export function useDashboardStats(urlSessionId: string, selectedId: string | undefined, signedIn: boolean) {
  const router = useRouter();
  const params = useSearchParams();
  const linked = params.get('stats') === '1' ? urlSessionId : '';
  const enabled = useComponentEnabled('contextstats');
  // Null follows the current link. An empty string is an explicit close,
  // including while Next is replacing the URL after a timeline visit.
  const [statsFor, setStatsFor] = useState<string | null>(null);
  useEffect(() => { setStatsFor(null); }, [urlSessionId, linked]);
  useEffect(() => {
    if (!enabled) setStatsFor(value => value === null ? null : '');
  }, [enabled]);
  const open = signedIn && enabled && !!selectedId && selectedId === urlSessionId &&
    (statsFor ?? linked) === selectedId;
  const reset = useCallback(() => setStatsFor(''), []);
  const change = useCallback((value: boolean) => {
    setStatsFor(value && selectedId ? selectedId : '');
    if (!value && linked && selectedId === linked) {
      const next = new URLSearchParams(params.toString());
      next.delete('stats');
      next.delete('stats_days');
      next.delete('stats_task');
      next.delete('stats_view');
      router.replace(`/dashboard?${next}`, { scroll: false });
    }
  }, [router, params, linked, selectedId]);

  return {enabled, open, change, reset};
}
