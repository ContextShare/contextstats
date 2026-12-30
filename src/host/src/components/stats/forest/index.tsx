import { useContext, useEffect, useReducer } from 'react';
import { RefreshCw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { ContextHelp } from '@/components/context-help';
import type { StatsForest } from '@/lib/stats-forest';
import { useStatsRead } from '../query';
import { control, count, panel, quiet } from '../display';
import { ContextUsageWindow } from '../context-usage';
import { ForestBrowser } from './browser';

function checkForest(data: StatsForest) {
  if (!Array.isArray(data?.tasks) || !Array.isArray(data.references)) throw Error('Invalid task forest');
}

export function TaskForest() {
  const router = useRouter();
  const [read, reload] = useReducer((n: number) => n + 1, 0);
  const { days, refresh } = useContext(ContextUsageWindow);
  const revision = refresh + read;
  const {data, pending: busy} = useStatsRead('/api/v1/stats/forest', checkForest, {router, refresh: revision});

  useEffect(() => {
    function onFocus() { if (!document.hidden) reload(); }
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  return <section aria-labelledby="task-forest" aria-busy={busy} className={panel+' scroll-mt-20 overflow-hidden'}>
    <header className="flex items-start justify-between gap-2 p-4">
      <div className="min-w-0">
        <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
          <span id="task-forest">Task forest</span>
          <ContextHelp label="Task forest" help="Unfinished tasks grow above the root, completed tasks below. Hover to preview or tap a point for details." />
          {data && <span className={'text-xs font-normal '+quiet}>
            {count(data.tasks.length)} {data.tasks.length===1 ? 'task' : 'tasks'} · {count(data.tasks.filter(task => !task.parent_id).length)} roots · All time
          </span>}
        </h2>
      </div>
      <button type="button" aria-label="Refresh forest" title="Refresh forest" className={control} disabled={busy}
        onClick={reload}>
        <RefreshCw size={16} aria-hidden className={busy ? 'motion-safe:animate-spin' : ''} />
      </button>
    </header>
    {data ? <ContextUsageWindow.Provider value={{ days, refresh: revision }}>
      <ForestBrowser data={data} refresh={reload} />
    </ContextUsageWindow.Provider> : busy
      ? <p role="status" className={quiet+' px-4 pb-6 text-sm'}>Loading task forest…</p>
      : <p role="alert" className="px-4 pb-6 text-sm">Unable to load your task forest. Use Refresh forest to try again.</p>}
  </section>;
}
