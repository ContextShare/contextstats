'use client';

import { ArrowDown, ArrowRight, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { focus } from '@cdk/styles';
import { touchTarget } from '@cdk/touch-card';
import { SiteNav } from '@/components/site-nav';
import { ContextHelp } from '@/components/context-help';
import { link as baseLink, panel, quiet } from '@/components/stats/display';
import { Overview } from '@/components/stats/overview';
import { TaskForest } from '@/components/stats/forest';
import { ContextUsagePanel, ContextUsageWindow } from '@/components/stats/context-usage';
import { checkOverview, firstPage, overviewPath, useStatsRead } from '@/components/stats/query';
import { useComponentPage } from '@/components/component-page';
import type { StatsOverview, StatsPage as PageQuery } from '@/lib/stats-overview';
import { refreshComponentSettings, useComponentEnabled } from '@/lib/use-component-settings';

type Days = StatsOverview['days'];
const pageTarget = touchTarget + ' [@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11' + focus;
const link = baseLink + ' ' + pageTarget;

function Disabled() {
  return <div role="status" className={`${panel} p-5 text-sm`}>
    <p className="font-medium">Stats is off.</p>
    <Link className={link} href="/settings#components">Manage components</Link>
  </div>;
}

// Changing Approvals also invalidates the totals. Only the server can
// recompute durations that include overlapping decision waits.
function Report({ days, query, setQuery }: {days: Days; query: PageQuery; setQuery: (value:PageQuery) => void}) {
  const router = useRouter();
  const check = useCallback((data: StatsOverview) => checkOverview(data, days, query), [days, query]);
  const {data, error, pending} = useStatsRead(overviewPath(days, query), check, {router});
  if (error === 'disabled') return <Disabled />;
  if (error === 'forbidden' || error === 'expired') return <p role="alert">Your account does not have access to personal Stats.</p>;
  if (error) return <p role="alert" className={`${panel} p-5 text-sm`}>
    Unable to load Stats. The session overview request failed. Refresh stats to try again.
  </p>;
  if (!data) return <p role="status" className={`${panel} p-6 text-sm ${quiet}`}>Loading stats…</p>;
  return <Overview data={data} pending={pending} change={setQuery} />;
}

export default function StatsPage() {
  const { settings, failed, visible } = useComponentPage('/login?next=/stats');
  const [days, setDays] = useState<Days>(30);
  // Keep just these nonprivate controls across a tab switch or refresh.
  // The report and its private data still unmount when the page is hidden.
  const [query,setQuery] = useState(firstPage);
  const [refresh, setRefresh] = useState(0);
  const enabled = useComponentEnabled('contextstats');
  const approvalsEnabled = useComponentEnabled('contextapproval');
  const available = settings?.components.find(item => item.id === 'contextstats')?.available;

  return <>
    <SiteNav />
    <main className="min-w-0 w-full space-y-5 px-4 pb-12 pt-6 text-slate-950 dark:text-slate-50 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Stats</h1>
        <div className="flex flex-wrap gap-x-4">
          {visible && settings?.editable && enabled && <>
            <a className={link} href="#session-analytics">Session analytics <ArrowDown size={14} aria-hidden /></a>
            <a className={link} href="#compare-sessions">Compare sessions <ArrowDown size={14} aria-hidden /></a>
          </>}
          <Link className={link} href="/dashboard" prefetch={false}>View all sessions <ArrowRight size={16} aria-hidden /></Link>
        </div>
      </header>
      {!visible ? null : failed ? <p role="alert" className="text-sm">
        Unable to load Stats. Account settings are unavailable.{' '}
        <button type="button" className={pageTarget + ' underline'} onClick={refreshComponentSettings}>Retry</button>
      </p> : !settings ? <p role="status" className={quiet}>Checking access…</p>
        : !settings.editable ? <p role="status">Sign in with a Casdoor account to see personal Stats.</p>
        : !available ? <p role="status">Stats is unavailable on this server.</p>
        : !enabled ? <Disabled /> : <ContextUsageWindow.Provider value={{ days, refresh }}>
          <TaskForest />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center max-lg:[&_button]:size-11 [@media(pointer:coarse)]:[&_button]:size-11">
              <h2 id="session-analytics" className="scroll-mt-20 text-xl font-semibold">Session analytics</h2>
              <ContextHelp label="Session analytics" help="Personal, unarchived sessions active during the selected days. Totals include full sessions across all pages. Remote context uses request dates." />
            </div>
            <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
              <div role="group" aria-label="Session activity window"
                className="flex min-w-0 flex-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                {([7, 30, 90] as const).map(value => <button key={value} type="button" aria-pressed={days === value}
                  onClick={() => {
                    if (days !== value) {
                      setDays(value);
                      setQuery(old => ({...old,page:1}));
                    }
                  }}
                  className={`${pageTarget} min-h-9 flex-1 whitespace-nowrap rounded-md px-2 text-xs font-medium sm:px-3 sm:text-sm ${days === value
                    ? 'bg-white text-sky-800 shadow-sm dark:bg-slate-950 dark:text-sky-300'
                    : 'text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white'}`}>
                  {value} days
                </button>)}
              </div>
              <button type="button" aria-label="Refresh stats" title="Refresh stats"
                className={'inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800' + focus}
                onClick={() => setRefresh(n => n + 1)}>
                <RefreshCw size={17} aria-hidden />
              </button>
            </div>
          </div>
          <ContextUsagePanel />
          <Report key={`${days}-${refresh}-${approvalsEnabled}`} days={days} query={query} setQuery={setQuery} />
        </ContextUsageWindow.Provider>}
    </main>
  </>;
}
