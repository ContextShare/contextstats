import type { Timeline, TimelineRow } from '@/lib/stats/timeline.mjs';
import { validActionDetails } from '@/lib/action-detail-contract.mjs';
import { coverageMs, type ActivityEvent } from '@/lib/stats/activity.mjs';
import { laneInfo, waiting } from './activity-labels';

export type Entry = { row: TimelineRow; label: string; detail: string; sources?: string[] };
export type Spotlight = { entry: Entry; fromMessage: boolean };
export const kinds = { round: 'Turn', message: 'Message', model: 'Model request', tool: 'Tool' };
export const sources = { provider: 'Provider', recorded: 'Recorded', observed: 'Observed', unavailable: 'Unmeasured' };

// Never display a raw argument or an unrecognized label, even when a
// different server version returned the event. Keep source links separate.
export function operationName(row: TimelineRow) {
  const detail = row.kind === 'tool' && validActionDetails(row.detail) ? row.detail : undefined;
  const tool = detail?.name ?? (row.tool === 'other' ? row.action ? null : 'Tool name unavailable' : row.tool);
  const name = row.action ? laneInfo[row.action].label + (tool ? ' · ' + tool : '') : tool ?? kinds[row.kind];
  return { name: detail?.commands?.length ? name + ' · ' + detail.commands.join(' → ') : name, sources: detail?.sources };
}

// A report may contain only some counters. Each aggregate represents the
// reports supplying that field, independently of other counter availability.
export function countReports(rows: TimelineRow[], round?: number) {
  const counts = {input:0, output:0, cached:0, reasoning:0, total:0};
  const fields = Object.keys(counts) as Array<keyof typeof counts>;
  for (const row of rows) {
    if (!row.measured || row.kind === 'round' || (round != null && row.round !== round)) continue;
    for (const field of fields) if (row.usage[field] !== null) counts[field]++;
  }
  return counts;
}

export function tokensReported(row: TimelineRow) {
  if (!row.measured || row.kind === 'round') return '';
  const { input, output, cached, reasoning, total } = row.usage;
  if (total !== null) return total.toLocaleString() + (total === 1 ? ' token' : ' tokens');
  const values = { input, output, cached, reasoning };
  return Object.entries(values).filter(([, value]) => value !== null)
    .map(([field, value]) => value!.toLocaleString() + ' ' + field).join(' · ');
}

// Response elapsed time may contain tool activity. A first-token wait is
// one of several explicit waits. Never add these overlapping clocks.
export function responseTiming(events: readonly ActivityEvent[]) {
  return {
    elapsed: coverageMs(events.filter(e=>e.lane==='response_elapsed')),
    firstToken: coverageMs(events.filter(e=>e.lane==='model_wait')),
    waits: coverageMs(events.filter(e=>waiting(e.lane))),
  };
}

export function matchesEvent(event: ActivityEvent, entry: Entry | undefined, kind: string, term: string) {
  const { row, lane } = event;
  if (kind === 'tokens') {
    if (!row?.measured || row.kind === 'round') return false;
  } else if (kind === 'wait') {
    if (!waiting(lane)) return false;
  } else if (kind !== 'all' && kind !== row?.kind && kind !== lane) return false;
  if (!term) return true;
  return [entry?.detail, row?.tool, row?.state, lane, laneInfo[lane].label, ...(entry?.sources ?? [])]
    .join(' ').toLowerCase().includes(term);
}

// The ordinal identifies a transcript message. Within a turn the operation
// number distinguishes repeated calls to the same tool at that anchor.
export function describeRows(rows: TimelineRow[]): Entry[] {
  const numbers = new Map<number, number>();
  return rows.map(row => {
    const turn = 'Turn ' + row.round;
    const anchor = 'Message #' + row.ordinal;
    if (row.kind === 'round') return { row, label: turn, detail: turn + ' · ' + anchor };
    if (row.kind === 'message') {
      return { row, label: row.role + ' #' + row.ordinal, detail: turn + ' · ' + anchor + ' · ' + row.role };
    }
    const number = (numbers.get(row.round) ?? 0) + 1;
    numbers.set(row.round, number);
    const { name, sources } = operationName(row);
    return { row, sources, label: name + ' · ' + number, detail: `${turn} · Operation ${number} · ${name} · ${anchor}` };
  });
}

export function duration(ms: number | null) {
  if (ms === null) return 'Unmeasured';
  if (ms < 1000) return ms + ' ms';
  if (ms < 60000) return ms / 1000 + ' s';
  if (ms < 3600000) return Math.floor(ms / 60000) + 'm ' + Math.floor(ms % 60000 / 1000) + 's';
  return Math.floor(ms / 3600000) + 'h ' + Math.floor(ms % 3600000 / 60000) + 'm';
}

export function clock(ms: number | null, date = false) {
  if (ms === null) return 'Unmeasured';
  const time = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, '0');
  return (date ? time.toLocaleDateString() + ' ' : '') +
    [time.getHours(), time.getMinutes(), time.getSeconds()].map(pad).join(':') + '.' +
    String(time.getMilliseconds()).padStart(3, '0');
}

export function position(row: TimelineRow, timeline: Timeline) {
  const origin = timeline.startMs;
  const limit = timeline.endMs;
  const point = row.startMs ?? row.endMs;
  if (origin === null || limit === null || point === null) return null;
  const percent = (ms: number) => limit === origin ? 50 : Math.max(0, Math.min(100, 100 * (ms - origin) / (limit - origin)));
  const left = percent(point);
  const right = percent(row.endMs ?? point);
  return { left, width: Math.max(0, right - left) };
}
