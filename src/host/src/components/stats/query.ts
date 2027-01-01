import { useEffect, useState } from 'react';
import { browserSession } from '@/lib/client-auth';
import { refreshComponentSettings } from '@/lib/use-component-settings';
import type { EfficiencyMetrics, StatsOverview, StatsPage } from '@/lib/stats-overview';
import { validUsageId } from '@/lib/session-stats/context-usage-contract';
import { laneInfo } from '@/components/dashboard/activity-labels';
import { utcDays } from './chart-data';

// The browser opens on input usage. Unspecified API sorts still mean recent.
export const firstPage: StatsPage = { page: 1, limit: 10, sort: 'input', order: 'desc' };

type ReadResult<T> = {data: T; current: () => boolean} | 'expired' | 'forbidden' | 'disabled' | 'missing' | 'failed';
type ReadOptions = { refresh?: number; timeoutMs?: number; router?: {replace: (url: string) => void} };

export async function readStats<T>(path: string, signal: AbortSignal, check: (data: T) => void): Promise<ReadResult<T> | undefined> {
  if (signal.aborted) return;
  const reader = browserSession();
  if (!reader?.personal) return 'forbidden';
  const {current} = reader;
  try {
    // Personal GETs use the session cookie. Never sample a new bearer token after checking the reader.
    const response = await fetch(path, {signal, credentials: 'same-origin', redirect: 'error', cache: 'no-store'});
    if (signal.aborted) return;
    if (!current()) return 'forbidden';
    if (response.status === 401) return 'expired';
    if (response.status === 403) return 'forbidden';
    if (response.status === 404) return 'missing';
    if (!response.ok) return 'failed';
    const data = await response.json();
    if (signal.aborted) return;
    if (!current()) return 'forbidden';
    if (data?.disabled) return 'disabled';
    check(data);
    return {data, current};
  } catch {
    if (!signal.aborted) return current() ? 'failed' : 'forbidden';
  }
}

// Callers key the panel by scope. Keep its table, graph and dialog mounted
// across page changes and refreshes only while the original reader is current.
export function useStatsRead<T>(path: string, check: (data: T) => void,
  {refresh = 0, timeoutMs = 30_000, router}: ReadOptions = {}) {
  const [last, setLast] = useState<{path: string; refresh: number; result: ReadResult<T>}>();
  useEffect(() => {
    if (router && document.hidden) return;
    const controller = new AbortController();
    function finish(result?: ReadResult<T>) {
      if (!result || controller.signal.aborted || (router && document.hidden)) return;
      setLast({path, refresh, result});
      if (result === 'expired' || result === 'forbidden' || result === 'disabled') refreshComponentSettings();
      if (result === 'expired') router?.replace('/login?next=/stats');
    }
    const timer = window.setTimeout(() => {
      finish('failed');
      controller.abort();
    }, timeoutMs);
    void readStats(path, controller.signal, check).then(finish).finally(() => window.clearTimeout(timer));
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [path, check, refresh, timeoutMs, router]);
  const pending = last?.path !== path || last?.refresh !== refresh;
  const result = last?.result;
  const data = typeof result === 'object' && result.current() ? result.data : undefined;
  const error = pending || data ? undefined : typeof result === 'string' ? result : 'forbidden';
  return {data, error, pending};
}

// The recording always spans the whole session. Only its context report
// inherits the overview window. Keep old 30-day bookmarks unchanged.
export function timelinePath(sessionId: string, days: number, taskId?: string) {
  const path = '/dashboard?session=' + encodeURIComponent(sessionId) + '&stats=1';
  const range = days === 7 || days === 90 ? '&stats_days=' + days : '';
  return path + range + (taskId ? '&stats_task=' + encodeURIComponent(taskId) : '');
}

export function contextPath(sessionId: string, days: number, taskId?: string) {
  return timelinePath(sessionId, days, taskId) + '&stats_view=context';
}

// Distinguish a malformed filter from an intentionally unfiltered report.
export function timelineTask(query: Pick<URLSearchParams, 'getAll'>) {
  const values = query.getAll('stats_task');
  if (!values.length) return undefined;
  return values.length === 1 && validUsageId(values[0]) ? values[0] : null;
}

export function timelineDays(query: Pick<URLSearchParams, 'getAll'>): StatsOverview['days'] {
  const values = query.getAll('stats_days');
  if (values.length !== 1) return 30;
  return values[0] === '7' ? 7 : values[0] === '90' ? 90 : 30;
}

export function overviewPath(days: StatsOverview['days'], query: StatsPage) {
  const params = new URLSearchParams({ days: String(days) });
  if (query.page !== firstPage.page) params.set('page', String(query.page));
  if (query.limit !== firstPage.limit) params.set('limit', String(query.limit));
  if (query.sort !== 'recent') params.set('sort', query.sort);
  if (query.sort !== 'recent' || query.order !== 'desc') params.set('order', query.order);
  if (query.measured) params.set('measured','1');
  return '/api/v1/stats?' + params;
}

function hasMetrics(m: EfficiencyMetrics) {
  return Number.isSafeInteger(m?.sessions) && m.sessions >= 0 &&
    Number.isSafeInteger(m.usage_events) && m.usage_events >= 0 && m.cache && m.output && m.complete &&
    m.turns && m.ttft && m.failures && m.compactions && m.waiting && m.coverage;
}

export function checkOverview(data: StatsOverview, days: StatsOverview['days'], query: StatsPage) {
  const compared = data.compared ?? data.total;
  if (!!query.measured !== !!data.measured || !Number.isSafeInteger(compared) || compared<0 || compared>data.total ||
    (query.measured && data.compared===undefined) || data.days !== days || data.sort !== query.sort || data.order !== query.order || data.limit !== query.limit ||
    !Number.isSafeInteger(data.total) || data.total < 0 ||
    data.page !== Math.min(query.page, Math.max(1, Math.ceil(compared / query.limit))) ||
    !data.summary?.usage || !data.summary.partial || !data.summary.coverage || !data.summary.paired ||
    !hasMetrics(data.efficiency?.overall) || data.efficiency.overall.sessions !== data.total ||
    !Array.isArray(data.efficiency.projects) ||
    data.efficiency.projects.some(p => typeof p.name !== 'string' || (!p.earlier && !p.recent) ||
      (p.earlier && !hasMetrics(p.earlier)) || (p.recent && !hasMetrics(p.recent))) ||
    !Array.isArray(data.sessions) || !Array.isArray(data.actions) || data.sessions.length > data.limit ||
    data.sessions.some(row => !row.id || !row.usage || !row.partial || typeof row.title !== 'string') ||
    data.actions.some(row => !Object.prototype.hasOwnProperty.call(laneInfo, row.lane)) ||
    !Array.isArray(data.trend?.projects)) throw new Error('Invalid stats overview');
  const dates = new Set(utcDays(data.trend, days));
  const ids = new Set<string | null>();
  for (const project of data.trend.projects) {
    if (typeof project.name !== 'string' || ids.has(project.id) ||
        !Array.isArray(project.days) || project.days.length > dates.size ||
        project.days.some(row => !row.usage || !dates.has(row.day))) throw new Error('Invalid daily stats');
    ids.add(project.id);
  }
}
