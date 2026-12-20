import type { TimelineRow } from '@/lib/stats/timeline.mjs';
import { publicSource } from '@/lib/action-detail-contract.mjs';
import { clock, duration, sources, type Entry } from './stats-display';

const names = { input: 'Input', output: 'Output', cached: 'Cached', reasoning: 'Reasoning', total: 'Total' };
export function TokenBreakdown({ usage, counts, reports }: { usage: TimelineRow['usage'];
  counts?: Record<keyof TimelineRow['usage'], number>; reports?: number }) {
  return <span className="inline-flex flex-wrap gap-x-3 tabular-nums">
    {(Object.keys(names) as Array<keyof typeof names>).map(key =>
      <span key={key}>{names[key]} <strong>{usage[key]?.toLocaleString() ?? '—'}</strong>
        {counts && reports && counts[key]>0 && counts[key]<reports
          ? ' ('+counts[key].toLocaleString()+' of '+reports.toLocaleString()+' reports)' : null}
      </span>)}
  </span>;
}

export function SourceLinks({ entry, compact=false }: { entry: Entry; compact?: boolean }) {
  if (entry.row.kind !== 'tool' || entry.row.tool !== 'web' && !entry.sources) return null;
  const urls = entry.sources?.filter(url => typeof url === 'string' && publicSource(url) === url);
  if (!urls?.length) return compact ? null : <p>No public source URL was recorded for this lookup.</p>;
  return <div className="my-1 grid min-w-0 gap-1 [overflow-wrap:anywhere]">
    {!compact && <strong>{urls.length === 1 ? 'Source' : 'Sources'}</strong>}
    {urls.map(url => <a key={url} href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
      title={url} className={'py-1 text-sky-800 underline underline-offset-2 dark:text-sky-300' +
        (compact ? ' ml-3 min-w-0 truncate text-xs' : '')}>{url}</a>)}
  </div>;
}

export function ReportedUsage({ row }: { row: TimelineRow }) {
  if (row.measured > 0) return <div>
    <TokenBreakdown usage={row.usage} />
    <p>{row.kind === 'round' ? 'Sum of token reports for this turn.' : 'Tokens reported for this ' +
      (row.kind === 'message' ? 'message.' : 'response.')} Cached and reasoning tokens are included in input and output.</p>
  </div>;
  if (row.kind === 'tool') return <p>Token usage is reported per response. This tool has no separate token count.</p>;
  if (row.kind === 'model' && row.action && row.action !== 'response_elapsed') {
    return <p>Timing only. See Token reports for usage.</p>;
  }
  return <p>No token report for this {row.kind === 'round' ? 'turn' : row.kind === 'model' ? 'response' : 'message'}.</p>;
}

export function EventTime({ row }: { row: TimelineRow }) {
  if (row.startMs === null && row.endMs === null) return <span>No timestamp</span>;
  if (row.startMs === null || row.endMs === null) {
    return <span>Timestamp {clock(row.startMs ?? row.endMs, true)}</span>;
  }
  return <><span>Begin {clock(row.startMs, true)}</span><span>End {clock(row.endMs, true)}</span></>;
}

export function StatsDetail({ entry }: { entry: Entry }) {
  const { row, detail } = entry;
  return <section aria-label="Selected operation" aria-live="polite"
    className="mt-2 min-w-0 space-y-1 rounded-lg border border-sky-300 bg-sky-50 p-2 text-xs leading-5 text-slate-800 [overflow-wrap:anywhere] dark:border-sky-700 dark:bg-sky-950 dark:text-slate-100">
    <strong className="block text-sky-900 dark:text-sky-100">{detail}</strong>
    <SourceLinks entry={entry} />
    <p className="flex flex-wrap gap-x-2 tabular-nums">
      <span className="capitalize">{row.state}</span>
      {row.timeSource !== 'unavailable' && <span>{sources[row.timeSource]}</span>}
      {row.durationMs !== null && <span>Duration {duration(row.durationMs)}</span>}
    </p>
    <p className="flex flex-wrap gap-x-2 tabular-nums"><EventTime row={row}/></p>
    <ReportedUsage row={row}/>
  </section>;
}
