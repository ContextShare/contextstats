import { useComponentEnabled } from '@/lib/use-component-settings';
import type { StatEvent } from '@/lib/stats/timeline.mjs';
import type { DecisionWait } from '@/lib/stats/activity.mjs';
import type { Message } from '@/components/dashboard/types';
import type { ReportSource } from '@/components/dashboard/use-session-review';

export type Report = { events: StatEvent[]; decisionWaits: DecisionWait[]; notice?: string };

// Never render a partially downloaded timeline as a session total.
export async function readPages(get: (path: string) => Promise<unknown>, messages: Message[], progress: (n: number) => void) {
  const anchors = new Set(messages.map(message => message.id));
  const events: StatEvent[] = [];
  let decisionWaits: DecisionWait[] = [];
  let after = '';
  let count = 0;
  for (;;) {
    const page = await get('stats' + (after ? '?after=' + after : '')) as {
      disabled?: boolean; events: StatEvent[]; next: string | null; decision_waits?: DecisionWait[];
    };
    if (page?.disabled === true) return null;
    if (!Array.isArray(page?.events) || page.events.length > 200) throw new Error();
    if (!after && Array.isArray(page.decision_waits)) {
      if (page.decision_waits.length > 50000) throw new Error();
      decisionWaits = page.decision_waits.map(({start_ms, end_ms}) => ({start_ms, end_ms}));
    }
    count += page.events.length;
    if (count > 50000) throw new Error();
    for (const event of page.events) if (anchors.has(event.message_id)) events.push(event);
    if (page.next === null) return {events, decisionWaits};
    progress(count);
    if (!page.events.length || typeof page.next !== 'string' || !/^[a-f0-9]{64}$/.test(page.next) || page.next <= after) {
      throw new Error();
    }
    after = page.next;
  }
}

const full: ReportSource<Report> = {
  read: readPages,
  unavailable: {
    events: [], decisionWaits: [],
    notice: 'Session stats are unavailable because the timeline request failed. Showing message timestamps only.',
  },
};

const withoutDecisions: ReportSource<Report> = {
  async read(...args) {
    const page = await readPages(...args);
    return page && {events: page.events, decisionWaits: []};
  },
  unavailable: full.unavailable,
};

// Stable identities invalidate the previous report on a scope change.
export function useReportSource(open: boolean) {
  const decisions = useComponentEnabled('contextapproval');
  return open ? decisions ? full : withoutDecisions : null;
}
