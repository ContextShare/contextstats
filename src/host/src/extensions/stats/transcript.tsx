'use client';

import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { BarChart3 } from 'lucide-react';
import type { TranscriptOptions, TranscriptTools } from '@/components/dashboard/session-transcript';
import { SessionStats } from '@/components/dashboard/session-stats';
import { StatsDetail } from '@/components/dashboard/stats-detail';
import { describeRows } from '@/components/dashboard/stats-display';
import { ContextUsageWindow } from '@/components/stats/context-usage';
import { timelineDays, timelineTask } from '@/components/stats/query';
import { buildTimeline } from '@/lib/stats/timeline.mjs';
import type { Report } from './review';

type Target = { messageId: string } | { key: string };

// Keep selection local to this session. Auto-refreshes can only restore an
// exact match. Never attach a removed operation to its former row number.
export function useTranscriptTools({
  sessionId, enabled, open, onOpenChange, messages, report, progress, busy, error, refresh, revision,
}: TranscriptOptions<Report>): TranscriptTools {
  const params = useSearchParams();
  const usage = useMemo(() => {
    const linked = params.get('stats') === '1' && params.get('session') === sessionId;
    return { days: linked ? timelineDays(params) : 30, taskId: linked ? timelineTask(params) : undefined, refresh: revision };
  }, [params, sessionId, revision]);
  const {events, decisionWaits, notice} = report ?? { events: null, decisionWaits: [] };
  const [target, setTarget] = useState<Target | null>(null);
  const view = useMemo(() => {
    if (!open || !events) return null;
    try {
      const timeline = buildTimeline(messages, events);
      return { timeline, entries: describeRows(timeline.rows) };
    } catch {
      return null;
    }
  }, [events, messages, open]);
  const spotlight = useMemo(() => {
    if (!target || !view) return null;
    const entry = 'messageId' in target
      ? view.entries.find(({ row }) => row.kind === 'message' && row.messageId === target.messageId)
      : view.entries.find(({ row }) => row.key === target.key);
    return entry ? { entry, fromMessage: 'messageId' in target } : null;
  }, [target, view]);
  const locate = useCallback((messageId: string) => {
    setTarget({ messageId });
    onOpenChange(true);
  }, [onOpenChange]);

  const selection = useMemo(() => spotlight ? {
    messageId: spotlight.entry.row.messageId,
    attributes: { 'data-stats-selected': true },
    detail: <StatsDetail entry={spotlight.entry} />,
  } : undefined, [spotlight]);

  if (!enabled) return {};
  return {
    action: message => <button type="button" onClick={() => locate(message.id)}
      title="Show in session stats" aria-label={`Show stats for message #${message.ordinal}`}
      className="inline-flex min-h-7 min-w-7 items-center justify-center rounded hover:bg-sky-200/30">
      <BarChart3 size={15} aria-hidden="true" />
    </button>,
    spotlight: selection,
    panel: <ContextUsageWindow.Provider value={usage}>
      <SessionStats sessionId={sessionId} open={open} onOpenChange={value => { setTarget(null); onOpenChange(value); }}
        contextFirst={params.get('stats') === '1' && params.get('session') === sessionId && params.get('stats_view') === 'context'}
        busy={busy} timeline={view?.timeline} entries={view?.entries} spotlight={spotlight}
        decisionWaits={decisionWaits} progress={progress}
        notice={notice || (events?.length === 0 && messages.length ? 'Unmeasured activity. Only message timestamps and any available decision intervals are shown.' : '')}
        error={error || (events && !view ? 'Session stats could not display this timeline because the measurements were invalid.' : '')}
        refresh={refresh} choose={key => setTarget(key ? { key } : null)} />
    </ContextUsageWindow.Provider>,
  };
}
