import Link from 'next/link';
import { ChartNoAxesGantt, ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { SessionInsight, StatsOverview, StatsPage, StatsSort } from '@/lib/stats-overview';
import { measures, share } from './chart-data';
import { contextSize, control, count, detailHints, duration, field, metricHints, pageRange, panel, quiet, sessionCount } from './display';
import { ContextHelp } from '@/components/context-help';
import { Table } from '@cdk/table';
import { sortControls } from '@cdk/sort';
import { Pager } from '@cdk/pager';
import { TouchDetail, touchCard, touchHeading, touchTarget, useCards } from '@cdk/touch-card';
import { PartialTokenCoverage } from './partial-usage';
import { ContextUsagePanel } from './context-usage';
import { contextPath, timelinePath } from './query';
import type { SessionHealth } from '@/lib/session-health/contract';
import { outcomes } from '@/components/session-health/summary';
import { useHealth } from '@/components/session-health/use-health';

const labels = {
  title: 'Session', recent: 'Last active', input: 'Input tokens', context: 'Remote context', tokens: measures.total,
  timed: 'Measured time', waiting: 'Waiting', tools: 'Tool calls', failures: 'Failures', retries: 'Retries',
} satisfies Record<StatsSort, string>;
type Metric = Exclude<StatsSort,'title' | 'recent'>;
const widths = {title: 220, recent: 124, input: 136, context: 156, tokens: 136, timed: 144, waiting: 114, tools: 118, failures: 114, retries: 104};

const metrics: Record<Metric, (row: SessionInsight) => number | null> = {
  input: row => row.usage.input, context: row => row.context_bytes, tokens: row => row.usage.total,
  timed: row => row.timed_ms, waiting: row => row.wait_ms, tools: row => row.tools,
  failures: row => row.failures, retries: row => row.retries,
};
const detailMetrics = ['timed', 'waiting', 'tools', 'failures', 'retries'] as const;
const tokenDetails = ['cached', 'output', 'reasoning'] as const;
const formatMetric = (id: Exclude<Metric,'context'>, value: number | null) =>
  id === 'timed' || id === 'waiting' ? duration(value) : count(value);

function Breakdown({ id, session }: { id: Metric; session: SessionInsight }) {
  const { usage, wait_ms, timed_ms } = session;
  // Use the reported components directly. Partial totals cannot establish
  // a missing output count or how much of the input was uncached.
  if (id === 'input' && usage.cached !== null)
    return <p className="mt-1">{measures.cached} · <strong>{count(usage.cached)}</strong></p>;
  if (id === 'tokens') return <>
    {usage.output !== null && <p className="mt-1">{measures.output} · <strong>{count(usage.output)}</strong></p>}
    {usage.reasoning !== null && <p className="mt-1">{measures.reasoning} · <strong>{count(usage.reasoning)}</strong></p>}
  </>;
  if (id === 'timed' && wait_ms !== null)
    return <p className="mt-1">{labels.waiting} · <strong>{duration(wait_ms)}</strong></p>;
  const percent = id === 'waiting' && share(wait_ms, timed_ms);
  return percent ? <p className="mt-1">Share of measured time · <strong>{percent}</strong></p> : null;
}

function Signal({label, description}: {label: string; description: string}) {
  return <span className="relative mt-1 block text-xs font-normal" data-session-health>
    <ContextHelp text label={label} help={description} />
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

function SessionRow({ session, days, expanded, toggle, health, visible, cards }: {
  days: StatsOverview['days'];
  session: SessionInsight; expanded: boolean; toggle: () => void; health?: SessionHealth;
  visible: Metric[]; cards: boolean;
}) {
  const label = useId();
  const details = useId();
  const { title, last_active, usage, timed_ms, wait_ms } = session;
  const extra = expanded ? [
    ...detailMetrics.map(id => [labels[id], formatMetric(id, metrics[id](session)), metricHints[id]]),
    ['Elapsed time', duration(session.elapsed_ms), detailHints.elapsed],
    ['Time unmeasured', duration(session.unmeasured_ms), detailHints.unmeasured],
    ['Waiting share of measured time', share(wait_ms, timed_ms) ?? 'Unmeasured', detailHints.waitShare],
    [measures.input, count(usage.input), metricHints.input],
    ...tokenDetails.map(id => [measures[id], count(usage[id]), detailHints[id]]),
  ].filter(([,value]) => value !== 'Unmeasured') : [];
  const active = new Date(last_active);
  return <>
    <tr role="row" className={touchCard + ' grid grid-cols-1 items-start gap-x-2 text-xs tabular-nums min-[420px]:grid-cols-[minmax(0,1fr)_auto] lg:table-row lg:border-t lg:border-slate-200 lg:hover:bg-slate-50 dark:lg:border-slate-800 dark:lg:hover:bg-slate-800/50'}>
      <th scope="row" role="rowheader" className="min-w-0 text-left [overflow-wrap:anywhere] max-lg:self-center lg:py-3 lg:pl-5 lg:pr-2">
        <h3 id={label} className={touchHeading + ' lg:text-sm lg:font-semibold ' + (expanded ? '' : 'line-clamp-2')} dir="auto">{title}</h3>
        {session.project_name && <span dir="auto" className={'mt-1 font-normal ' + quiet + (expanded ? ' block' : ' line-clamp-1')}>
          {session.project_name}
        </span>}
        {health && <Signals data={health} />}
      </th>
      <td role="cell" className={'min-w-0 max-lg:flex max-lg:items-center min-[420px]:max-lg:text-right lg:px-1 lg:py-3 ' + quiet}>
        <time dateTime={last_active} className="min-[420px]:max-lg:max-w-24 [overflow-wrap:anywhere]">
          <span className="sr-only lg:hidden">Last active </span>
          {active.toLocaleDateString(undefined, { dateStyle: 'medium' })}{' '}
          <span className="min-[420px]:block lg:mt-1">{active.toLocaleTimeString(undefined, { timeStyle: 'short' })}</span>
        </time>
        {cards && <ContextHelp label={labels.recent} help={metricHints.recent} />}
      </td>
      {visible.map(id => {
        const value = metrics[id](session);
        const cell = 'col-span-full min-w-0 text-left [overflow-wrap:anywhere] lg:px-1 lg:py-3 lg:text-right';
        if (value === null) return <td key={id} role="cell" data-metric={id} className={cell+' hidden lg:table-cell'}>
          <span className={quiet} title="No measurement reported">
            <span aria-hidden>—</span><span className="sr-only">No measurement reported</span>
          </span>
        </td>;
        const amount = id === 'context' ? contextSize(value) : formatMetric(id, value);
        const display = <>
          <span className={id === 'failures' && value ? 'font-semibold text-rose-700 dark:text-rose-300' : 'lg:font-medium'}>{amount}</span>
          {id === 'tokens' && session.partial.missing_total > 0 &&
            <span className="block text-[11px] text-amber-800 dark:text-amber-300">Partial</span>}
        </>;
        const context = id === 'context' && <Link prefetch={false} href={contextPath(session.id, days)}
          className={touchTarget + ' font-medium text-sky-800 hover:underline dark:text-sky-300 max-lg:inline-flex max-lg:items-center max-lg:underline'}
          aria-describedby={label}>{amount}</Link>;
        return <td key={id} role="cell" data-metric={id} className={cell}>
          {cards ? <TouchDetail label={labels[id]} value={display}>
            <p>{metricHints[id]}</p>
            <Breakdown id={id} session={session} />
            {context && <p>View context history for {context}</p>}
          </TouchDetail> : context || display}
        </td>;
      })}
      <td role="cell" className="col-span-full max-lg:border-t max-lg:border-slate-200 max-lg:dark:border-slate-700 lg:py-1 lg:pl-1 lg:pr-4">
        <div className="flex items-center justify-end gap-1">
          <Link href={timelinePath(session.id, days)} prefetch={false}
            className={touchTarget + ' inline-flex size-10 items-center justify-center rounded text-sky-800 hover:bg-sky-100 dark:text-sky-300 dark:hover:bg-sky-950'}
            title="View timeline" aria-label="View timeline" aria-describedby={label}>
            <ChartNoAxesGantt size={18} aria-hidden />
          </Link>
          <button type="button" aria-expanded={expanded} aria-controls={details} aria-describedby={label} aria-label="Details"
            title={expanded ? 'Hide details' : 'Show details'}
            className={touchTarget + ' inline-flex size-10 items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-800 ' + quiet}
            onClick={toggle}><ChevronDown size={18} aria-hidden className={expanded ? 'rotate-180' : ''} /></button>
        </div>
      </td>
    </tr>
    <tr id={details} hidden={!expanded} role="row" className={expanded ? 'block lg:table-row' : 'hidden'}>
      <td role="cell" colSpan={visible.length + 3} className="block pb-3 lg:table-cell lg:px-5">
        {expanded && <div role="region" aria-labelledby={label} className="rounded-lg bg-slate-50 p-3 dark:bg-slate-950">
          {!!extra.length && <dl className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4 lg:grid-cols-6">
            {extra.map(([name, value, hint]) => <div key={name}>
              <dt className={'flex items-center text-xs [overflow-wrap:anywhere] ' + quiet}><span>{name}</span><ContextHelp label={name} help={hint} /></dt>
              <dd className="mt-1 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{value}</dd>
            </div>)}
          </dl>}
          <PartialTokenCoverage partial={session.partial} />
          <ContextUsagePanel sessionId={session.id} />
          {health && !health.verified && <p className={'mt-3 text-xs leading-5 ' + quiet}>
            No sync receipt.{' '}
            <Link className={touchTarget+' inline-flex items-center underline'} prefetch={false} href={'/settings?session='+encodeURIComponent(session.id)+'#diagnostics'}>Check sync</Link>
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
  const { sessions, page, limit, sort, order, measured } = data;
  const cards = useCards();
  const total = data.compared ?? data.total;
  const byContext = sort==='input' || sort==='context';
  const sorting = sortControls<StatsSort>({
    labels, value: sort, order, ascending: ['title'], busy: pending,
    headerClassName: 'min-h-10 max-w-[calc(100%-1.5rem)] font-medium',
    change: (column, direction) => request({
      sort: column, order: direction, measured: column === sort ? measured : column === 'context',
    }),
  });
  // Keep the comparison about context costs. Only promote secondary
  // counters for an explicit sort or failures that need attention.
  const visible = sorting.keys.filter((id): id is Metric => {
    if (id==='title' || id==='recent') return false;
    if (id===sort || id==='input' || id==='context' || id==='tokens')
      return sessions.some(session => metrics[id](session) !== null);
    return id==='failures' && sessions.some(session => (session.failures ?? 0)>0);
  });
  if (byContext) visible.sort((a,b)=>Number(b===sort)-Number(a===sort));
  const columns: StatsSort[] = ['title','recent',...visible];
  const health = useHealth(sessions.map(session => session.id));
  const [expanded, setExpanded] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const jump = useRef(false);
  const pages = Math.ceil(total / limit);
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
  return <section className={panel+' max-lg:[&_button]:min-h-11 max-lg:[&_button]:min-w-11'} aria-labelledby="compare-sessions">
    <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:px-5 lg:py-4">
      <div className="max-lg:flex max-lg:w-full max-lg:flex-wrap max-lg:items-center max-lg:justify-between max-lg:gap-2">
        <h2 id="compare-sessions" ref={heading} tabIndex={-1} className="scroll-mt-24 font-semibold max-lg:text-lg">Compare sessions</h2>
        <p role="status" className="text-xs max-lg:rounded-full max-lg:bg-teal-50 max-lg:px-2.5 max-lg:py-1 max-lg:text-teal-900 max-lg:dark:bg-teal-950 max-lg:dark:text-teal-100 lg:mt-1 lg:text-slate-600 lg:dark:text-slate-400">{pending ? 'Updating sessions…' :
          total === 0 ? 'No measurements for this window' :
          (pages > 1 ? pageRange(page, limit, sessions.length) + ' of ' : '') +
          sessionCount(total)}</p>
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-center gap-1">
          {sorting.select('Sort sessions', field+' '+touchTarget)}
          <ContextHelp label="session sorting" help={metricHints[sort]} />
        </div>
        {sorting.direction(control+' '+touchTarget)}
        {byContext && <div className="inline-flex items-center">
          <label className={touchTarget+' inline-flex min-h-10 cursor-pointer items-center gap-2 text-sm ' + quiet}>
            <input type="checkbox" className="h-4 w-4 accent-sky-700" checked={!!measured} disabled={pending}
              onChange={event=>request({measured:event.target.checked})} />
            Only measured
          </label>
          <ContextHelp label="Only measured" help={detailHints.measured} />
        </div>}
        {total > 10 && <label className={'flex items-center gap-2 text-sm ' + quiet}>Rows
          <select aria-label="Sessions per page" value={limit} aria-disabled={pending} className={field+' '+touchTarget}
            onChange={event => request({ limit: Number(event.target.value) as StatsPage['limit'] })}>
            {[10, 25, 50].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>}
      </div>
    </div>
    {total>0 && <Table label="Session comparison" busy={pending} storageKey="pcp_stats_columns"
      className={'block w-full table-fixed text-left lg:table ' + (pending ? 'opacity-60' : '')}
      headClassName="hidden bg-slate-50 text-xs lg:table-header-group dark:bg-slate-950"
      bodyClassName="block max-lg:space-y-2.5 max-lg:px-3 max-lg:pb-3 lg:table-row-group"
      caption={<>Sorted by {labels[sort].toLowerCase()}, {order === 'asc' ? 'ascending' : 'descending'}.</>}
      columns={[
        ...columns.map((column, i) => ({
          key: column, initial: widths[column], min: i === 0 ? 152 : 102,
          className: 'pr-3 ' + (i === 0 ? 'pl-5' : 'pl-1 ' + (i > 1 ? 'text-right' : '')),
          ...sorting.column(column, labels[column], <ContextHelp label={labels[column]} help={metricHints[column]} />),
        })),
        { key: 'actions', label: 'Session actions', initial: 112, min: 104, header: <span className="sr-only">Session actions</span> },
      ]}>
      {sessions.map(session => <SessionRow key={session.id} session={session} visible={visible} cards={cards} expanded={expanded === session.id}
        days={data.days} health={health.items?.get(session.id)}
        toggle={() => setExpanded(expanded === session.id ? null : session.id)} />)}
    </Table>}
    {pages>1 && <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-3 sm:px-5 dark:border-slate-800">
      <Pager label="Session" edges page={page} total={total} limit={limit} busy={pending}
        buttonClassName={control+' '+touchTarget} change={page => request({page})} />
    </footer>}
  </section>;
}
