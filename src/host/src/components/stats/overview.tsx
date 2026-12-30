import type { ReactNode } from 'react';
import { Clock3, Coins, Hourglass, MessagesSquare } from 'lucide-react';
import { ContextHelp } from '@/components/context-help';
import type { StatsOverview } from '@/lib/stats-overview';
import { count, coverage, detailHints, duration, metricHints, panel, quiet } from './display';
import { share } from './chart-data';
import { Actions, Tokens } from './distribution';
import { Efficiency } from './efficiency';
import { ProjectTrend } from './project-trend';
import { SessionComparison, type ComparisonProps } from './session-comparison';

function Totals({ total, summary }: Pick<StatsOverview, 'summary' | 'total'>) {
  const { timed_ms, wait_ms, usage, coverage: measured, paired } = summary;
  const waiting = share(paired.wait_ms, paired.timed_ms);
  const figures = [
    { label: 'Sessions', help: metricHints.title, icon: MessagesSquare, value: total, caption: null },
    { label: 'Measured time', help: metricHints.timed, icon: Clock3, value: timed_ms, time:true, caption: coverage(measured.timed, total) },
    { label: 'Time waiting', help: metricHints.waiting, icon: Hourglass, value: wait_ms, time:true, caption: coverage(measured.waiting, total) },
    { label: 'Recorded tokens', help: metricHints.tokens, icon: Coins, value: usage.total, caption: coverage(measured.total, total) +
      (usage.total !== null && summary.partial.missing_total ? ' · Partial' : '') },
  ].filter(item => item.value !== null);
  if (figures.length === 1) return null;
  return <section aria-label="Session totals" className={panel + ' overflow-hidden'}>
    <dl className={'grid grid-cols-2 ' + (figures.length === 4 ? 'lg:grid-cols-4' : figures.length === 3 ? 'lg:grid-cols-3' : '')}>
      {figures.map(({ label, help, icon: Icon, value, time, caption }, i) =>
        <div key={label} className={'min-w-0 border-slate-200 p-3 sm:p-5 dark:border-slate-800 ' +
          (i >= 2 ? 'border-t lg:border-t-0 ' : '') + (i % 2 ? 'border-l' : i ? 'lg:border-l ' : '') +
          (figures.length === 3 && i === 2 ? 'col-span-2 lg:col-span-1' : '')}>
          <dt className={'flex items-center gap-1.5 text-xs font-medium sm:text-sm ' + quiet}>
            <Icon size={15} aria-hidden className="hidden shrink-0 text-sky-600 dark:text-sky-300 min-[420px]:block" />
            <span>{label}</span><ContextHelp label={label} help={help} />
          </dt>
          <dd className="mt-2 tabular-nums">
            <span className="block text-base font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-2xl">{time ? duration(value) : count(value)}</span>
            {caption && <span className={'mt-1 block text-xs ' + quiet}>{caption}</span>}
          </dd>
        </div>)}
    </dl>
    {waiting && <p className={'border-t border-slate-200 px-3 py-2 text-xs leading-5 dark:border-slate-800 sm:px-5 ' + quiet}>
      Waiting share <strong>{waiting}</strong> · {count(paired.count)} {paired.count === 1 ? 'session' : 'sessions'}
      <ContextHelp label="Waiting share" help={detailHints.waitShare} />
    </p>}
  </section>;
}

export function Overview({ children, ...comparison }: ComparisonProps & { children?: ReactNode }) {
  const { data } = comparison;
  if (!data.total) return <section id="compare-sessions" className={panel + ' scroll-mt-24 px-4 py-10 text-center'}>
    <h2 className="font-semibold">No recent personal sessions</h2>
    <p className={'mt-2 text-sm ' + quiet}>No unarchived sessions were active in the last {data.days} days.</p>
  </section>;
  return <>
    <SessionComparison {...comparison} />
    <Totals summary={data.summary} total={data.total} />
    <ProjectTrend trend={data.trend} days={data.days} summary={data.summary} />
    <div className="grid gap-4 lg:grid-cols-2">
      <Actions actions={data.actions} />
      <Tokens summary={data.summary} total={data.total} />
    </div>
    <Efficiency report={data.efficiency} days={data.days} />
    {children}
  </>;
}
