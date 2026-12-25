import Link from 'next/link';
import { ArrowDown, ArrowRight, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { SessionInsight, StatsOverview, StatsPage, StatsSort } from '@/lib/stats-overview';
import { share } from './chart-data';
import { contextSize, control, count, duration, field, link, panel, quiet } from './display';
import { PartialTokenCoverage } from './partial-usage';
import { ContextUsagePanel } from './context-usage';
import { timelinePath } from './query';
import type { SessionHealth } from '@/lib/session-health/contract';
import { outcomes } from '@/components/session-health/summary';
import { useHealth } from '@/components/session-health/use-health';

const labels = {
  title: 'Session', recent: 'Last active', input: 'Input tokens', context: 'Remote context', tokens: 'Total tokens',
  timed: 'Measured time', waiting: 'Waiting', tools: 'Tool calls', failures: 'Failures', retries: 'Retries',
} satisfies Record<StatsSort, string>;
const sorts = Object.keys(labels) as StatsSort[];
type Metric = Exclude<StatsSort,'title' | 'recent'>;
const widths = {title: 18, recent: 10, input: 9, context: 10, tokens: 9, timed: 8, waiting: 8, tools: 5, failures: 6, retries: 5};

function metrics(row: SessionInsight): Record<Metric,number | null> {
  return {input: row.usage.input, context: row.context_bytes, tokens: row.usage.total, timed: row.timed_ms, waiting: row.wait_ms,
    tools: row.tools, failures: row.failures, retries: row.retries};
}

function Signal({label, description}: {label: string; description: string}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <span className="relative mt-1 block text-xs font-normal" data-session-health>
    <button type="button" className="rounded py-1 text-left text-sky-800 underline decoration-dotted underline-offset-4 dark:text-sky-300"
      aria-describedby={id} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
      onPointerEnter={event => { if (event.pointerType === 'mouse') setOpen(true); }}
      onPointerLeave={event => { if (event.pointerType === 'mouse') setOpen(false); }}
      onClick={() => setOpen(true)} onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
      {label}
    </button>
    <span id={id} role="tooltip" hidden={!open}
      className="absolute left-0 top-full z-10 w-56 max-w-full rounded bg-slate-900 p-2 leading-5 text-white shadow-md dark:bg-slate-100 dark:text-slate-950">
      {description}
    </span>
  </span>;
}

function Signals({data}: {data: SessionHealth}) {
  return <>
    {data.activity === 'waiting_approval' && <Signal label="Waiting for approval" description="An open decision for this task needs your response." />}
    {data.activity === 'working' && <Signal label="Working" description="The agent recently reported active work in this session." />}
    {data.activity === 'interrupted' && <Signal label="Turn interrupted" description="The latest recorded turn was cancelled." />}
    {data.owner && <Signal label={'Owner · ' + outcomes[data.owner]} description="The owner marked this outcome for the current recording. The task has its own status." />}
    {!data.owner && data.agent && <Signal label={'Agent suggests · ' + outcomes[data.agent]} description="The agent proposed this outcome. The owner can review it in the recording." />}
    {data.superseded && <Signal label="Review changes" description="The recording or task has changed since the owner reviewed it." />}
  </>;
}

function SessionRow({ session, days, expanded, toggle, health, visible }: {
  days: StatsOverview['days'];
  session: SessionInsight; expanded: boolean; toggle: () => void; health?: SessionHealth;
  visible: Metric[];
}) {
  const label = useId();
  const details = useId();
  const { title, last_active, usage, timed_ms, wait_ms } = session;
  const values = metrics(session);
  const extra = [
    ['Measured time', duration(session.timed_ms)], ['Waiting', duration(session.wait_ms)],
    ['Tool calls', count(session.tools)], ['Failures', count(session.failures)], ['Retries', count(session.retries)],
    ['Elapsed time', duration(session.elapsed_ms)], ['Time unmeasured', duration(session.unmeasured_ms)],
    ['Waiting share of measured time', share(wait_ms, timed_ms) ?? 'Unmeasured'],
    ['Input', count(usage.input)], ['Cached input', count(usage.cached)],
    ['Output', count(usage.output)], ['Reasoning output', count(usage.reasoning)],
  ].filter(([,value]) => value !== 'Unmeasured');
  const active = new Date(last_active);
  return <>
    <tr role="row" className="grid grid-cols-3 items-start gap-y-3 border-t border-slate-200 p-3 text-xs tabular-nums dark:border-slate-800 sm:px-5 lg:table-row lg:hover:bg-slate-50 dark:lg:hover:bg-slate-800/50">
      <th scope="row" role="rowheader" className="col-span-3 min-w-0 text-left [overflow-wrap:anywhere] lg:py-3 lg:pl-5 lg:pr-2">
        <h3 id={label} className={'text-sm font-semibold ' + (expanded ? '' : 'line-clamp-2')} dir="auto">{title}</h3>
        {session.project_name && <span dir="auto" className={'mt-1 font-normal ' + quiet + (expanded ? ' block' : ' line-clamp-1')}>
          {session.project_name}
        </span>}
        {health && <Signals data={health} />}
      </th>
      <td role="cell" className={'col-span-3 min-w-0 text-left lg:px-1 lg:py-3 ' + quiet}>
        <span className="lg:hidden">Active </span>
        <time dateTime={last_active}>
          {active.toLocaleDateString(undefined, { dateStyle: 'medium' })}{' '}
          <span className="lg:mt-1 lg:block">{active.toLocaleTimeString(undefined, { timeStyle: 'short' })}</span>
        </time>
      </td>
      {visible.map(id => <td key={id} role="cell" data-metric={id}
        className={'min-w-0 pr-1 text-left [overflow-wrap:anywhere] lg:px-1 lg:py-3 lg:text-right ' +
          (values[id] === null ? 'hidden lg:table-cell' : '')}>
        <span className={'mb-1 block text-[11px] tracking-tight min-[380px]:text-xs min-[380px]:tracking-normal lg:hidden ' + quiet}>
          {labels[id]}
        </span>
        {values[id] === null ? <span className={quiet} title="No measurement reported">
          <span aria-hidden>—</span><span className="sr-only">No measurement reported</span>
        </span> : id === 'context' ? <Link prefetch={false} href={timelinePath(session.id,days)+'&stats_view=context'}
          className="font-medium text-sky-800 hover:underline dark:text-sky-300" aria-describedby={label}>
          {contextSize(values[id])}
        </Link> : <span className={id === 'failures' && session.failures ? 'font-semibold text-rose-700 dark:text-rose-300' : 'font-medium'}>
          {id === 'timed' || id === 'waiting' ? duration(values[id]) : count(values[id])}
        </span>}
        {id === 'tokens' && usage.total !== null && session.partial.missing_total > 0 &&
          <span className="block text-[11px] text-amber-800 dark:text-amber-300">Partial</span>}
      </td>)}
      <td role="cell" className="col-span-3 lg:py-1 lg:pl-1 lg:pr-4">
        <div className="flex flex-wrap items-center justify-between gap-x-1 lg:flex-col lg:items-end">
          <Link href={timelinePath(session.id, days)} prefetch={false}
            className={link + ' lg:min-h-8 lg:text-xs'} aria-describedby={label}>
            View timeline <ArrowRight size={14} aria-hidden />
          </Link>
          <button type="button" aria-expanded={expanded} aria-controls={details} aria-describedby={label}
            className={'inline-flex min-h-10 items-center gap-1 rounded text-sm font-medium hover:underline lg:min-h-8 lg:text-xs ' + quiet}
            onClick={toggle}>Details <ChevronDown size={14} aria-hidden className={expanded ? 'rotate-180' : ''} /></button>
        </div>
      </td>
    </tr>
    <tr id={details} hidden={!expanded} role="row" className={expanded ? 'block lg:table-row' : 'hidden'}>
      <td role="cell" colSpan={visible.length + 3} className="block px-3 pb-3 lg:table-cell lg:px-5">
        {expanded && <div role="region" aria-labelledby={label} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
          {!!extra.length && <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {extra.map(([name, value]) => <div key={name}>
              <dt className={'text-xs ' + quiet}>{name}</dt>
              <dd className="mt-1 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{value}</dd>
            </div>)}
          </dl>}
          <PartialTokenCoverage partial={session.partial} />
          <ContextUsagePanel sessionId={session.id} />
          {health && !health.verified && <p className={'mt-3 text-xs leading-5 ' + quiet}>
            No sync receipt confirms this recording.{' '}
            <Link className="underline" prefetch={false} href={'/settings?session='+encodeURIComponent(session.id)+'#diagnostics'}>Check sync</Link>
          </p>}
        </div>}
      </td>
    </tr>
  </>;
}

export type ComparisonProps = {
  data: StatsOverview;
  pending: boolean;
  change: (next: StatsPage) => void;
};

export function SessionComparison({ data, pending, change }: ComparisonProps) {
  const { sessions, page, limit, sort, order, measured, has_more } = data;
  const total = data.compared ?? data.total;
  const byContext = sort==='input' || sort==='context';
  // Keep the comparison about context costs. Only promote secondary
  // counters for an explicit sort or failures that need attention.
  const visible = sorts.filter((id): id is Metric => {
    if (id==='title' || id==='recent') return false;
    if (id===sort || id==='input' || id==='context' || id==='tokens')
      return sessions.some(session => metrics(session)[id] !== null);
    return id==='failures' && sessions.some(session => (session.failures ?? 0)>0);
  });
  if (byContext) visible.sort((a,b)=>Number(b===sort)-Number(a===sort));
  const columns: StatsSort[] = ['title','recent',...visible];
  const health = useHealth(sessions.map(session => session.id));
  const [expanded, setExpanded] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const jump = useRef(false);
  const pages = Math.ceil(total / limit);
  const start = (page - 1) * limit;
  const SortIcon = order === 'asc' ? ArrowUp : ArrowDown;
  useEffect(() => {
    // The initial URL can arrive before the private report has loaded.
    if (location.hash==='#compare-sessions' && window.scrollY === 0)
      heading.current?.scrollIntoView({block:'start'});
  }, []);
  useEffect(() => {
    if (pending || !jump.current) return;
    jump.current = false;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [pending, data]);
  function request(next: Partial<StatsPage>) {
    if (pending) return;
    setExpanded(null);
    jump.current = next.page !== undefined;
    change({ limit, sort, order, measured, page: 1, ...next });
  }
  function by(column: StatsSort) {
    const direction = column === sort ? (order === 'asc' ? 'desc' : 'asc') : column === 'title' ? 'asc' : 'desc';
    request({ sort: column, order: direction, measured: column === sort ? measured : column === 'context' });
  }
  return <section className={panel} aria-labelledby="compare-sessions">
    <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
      <div>
        <h2 id="compare-sessions" ref={heading} tabIndex={-1} className="scroll-mt-24 font-semibold">Compare sessions</h2>
        <p role="status" className={'mt-1 text-xs ' + quiet}>{pending ? 'Updating sessions…' :
          total === 0 ? 'No measurements for this window' :
          (pages > 1 ? count(start + 1) + '–' + count(start + sessions.length) + ' of ' : '') +
          count(total) + (total === 1 ? ' session' : ' sessions')}</p>
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <label className={'flex min-w-0 items-center gap-2 text-sm ' + quiet}>Sort
          <select aria-label="Sort sessions" value={sort} onChange={event => by(event.target.value as StatsSort)}
            aria-disabled={pending} className={field}>
            {sorts.map(column => <option key={column} value={column}>{labels[column]}</option>)}
          </select>
        </label>
        <button type="button" className={control} aria-disabled={pending} onClick={() => by(sort)}
          aria-label={order === 'asc' ? 'Sort descending' : 'Sort ascending'}>
          <SortIcon size={16} aria-hidden /><span className="hidden sm:inline">{order === 'asc' ? 'Ascending' : 'Descending'}</span>
        </button>
        {byContext && <label className={'inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm ' + quiet}
          title={'Only include sessions with a recorded value for '+labels[sort].toLowerCase()}>
          <input type="checkbox" className="h-4 w-4 accent-sky-700" checked={!!measured} disabled={pending}
            onChange={event=>request({measured:event.target.checked})} />
          Only measured
        </label>}
        {total > 10 && <label className={'flex items-center gap-2 text-sm ' + quiet}>Rows
          <select aria-label="Sessions per page" value={limit} aria-disabled={pending} className={field}
            onChange={event => request({ limit: Number(event.target.value) as StatsPage['limit'] })}>
            {[10, 25, 50].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>}
      </div>
    </div>
    <details className={'px-4 pb-3 text-xs leading-5 sm:px-5 ' + quiet}>
      <summary className="w-fit cursor-pointer py-1 font-medium hover:underline">How to read metrics</summary>
      <p>Remote context counts bytes the site sent during the selected days. Open a size to check receipt and feedback.</p>
      <p>Input tokens include cached input. Total tokens include input and output. Both cover the full session. Partial totals omit incomplete reports.</p>
      <p>When sorting by input, sessions without input counts follow in order of remote context, total tokens, then recent activity.</p>
      <p>Measured time counts overlapping actions once and includes waiting. Elapsed time spans recorded events. Times are local.</p>
      <p>A dash means no measurement was recorded. Only measured hides missing values and includes recorded zeros. Open Details for timing, tools, context retrieval and sync checks.</p>
    </details>
    {total>0 && <table role="table" aria-label="Session comparison" aria-busy={pending}
      className={'block w-full table-fixed text-left lg:table ' + (pending ? 'opacity-60' : '')}>
      <caption className="sr-only">
        Sorted by {labels[sort].toLowerCase()}, {order === 'asc' ? 'ascending' : 'descending'}.
      </caption>
      <colgroup className="hidden lg:table-column-group">
        {columns.map(id => <col key={id} style={{ width: widths[id]+'%' }} />)}
        <col style={{ width: '12%' }} />
      </colgroup>
      <thead role="rowgroup" className="hidden bg-slate-50 text-xs lg:table-header-group dark:bg-slate-950">
        <tr role="row">
          {columns.map((column, i) => <th key={column} scope="col"
            aria-sort={column !== sort ? undefined : order === 'asc' ? 'ascending' : 'descending'}
            className={i === 0 ? 'pl-5' : 'px-1 ' + (i > 1 ? 'text-right' : '')}>
            <button type="button" aria-disabled={pending} aria-label={'Sort by ' + labels[column].toLowerCase()}
              onClick={() => by(column)} className="inline-flex min-h-10 items-center gap-0.5 font-medium hover:underline">
              {labels[column]}{sort === column && <SortIcon size={12} aria-hidden />}
            </button>
          </th>)}
          <th scope="col"><span className="sr-only">Session actions</span></th>
        </tr>
      </thead>
      <tbody role="rowgroup" className="block lg:table-row-group">
        {sessions.map(session => <SessionRow key={session.id} session={session} visible={visible} expanded={expanded === session.id}
          days={data.days} health={health.items?.get(session.id)}
          toggle={() => setExpanded(expanded === session.id ? null : session.id)} />)}
      </tbody>
    </table>}
    {pages>1 && <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-3 sm:px-5 dark:border-slate-800">
      <nav aria-label="Session pages" className="flex min-w-0 flex-wrap items-center gap-1">
        {([['First page', ChevronsLeft, 1], ['Previous page', ChevronLeft, page - 1]] as const).map(([name, Icon, next]) =>
          <button type="button" key={name} className={control} aria-label={name} disabled={page === 1 || pending}
            onClick={() => request({ page: next })}><Icon size={16} aria-hidden /></button>)}
        <span className="mx-1 text-xs tabular-nums">{count(page)} of {count(pages)}</span>
        {([['Next page', ChevronRight, page + 1], ['Last page', ChevronsRight, pages]] as const).map(([name, Icon, next]) =>
          <button type="button" key={name} className={control} aria-label={name} disabled={!has_more || pending}
            onClick={() => request({ page: next })}><Icon size={16} aria-hidden /></button>)}
      </nav>
    </footer>}
  </section>;
}
