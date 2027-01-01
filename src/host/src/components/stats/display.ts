import { panel as surface } from '@cdk/styles';
import { touchTarget } from '@cdk/touch-card';
import type { StatsSort } from '@/lib/stats-overview';

export { quiet } from '@cdk/styles';
export { formatBytes as contextSize } from '@cdk/format';
export const panel = surface + ' shadow-sm';
export const link = 'inline-flex min-h-10 items-center gap-1.5 rounded text-sm font-medium text-sky-700 hover:underline dark:text-sky-300';
export const count = (value: number | null) => value == null ? 'Unmeasured' : value.toLocaleString();

export function pageRange(page: number, limit: number, shown: number) {
  const start = (page - 1) * limit;
  return count(start + 1) + '–' + count(start + shown);
}

export function duration(ms: number | null) {
  if (ms == null) return 'Unmeasured';
  if (ms < 1000) return count(ms) + ' ms';
  if (ms < 60000) return (ms / 1000).toLocaleString() + ' s';
  if (ms < 3600000) return Math.floor(ms / 60000) + 'm ' + Math.floor(ms % 60000 / 1000) + 's';
  return count(Math.floor(ms / 3600000)) + 'h ' + Math.floor(ms % 3600000 / 60000) + 'm';
}

export const field = touchTarget + ' min-h-10 min-w-0 max-w-full rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-50';
export const control = field + ' inline-flex shrink-0 items-center justify-center gap-1.5 font-medium hover:bg-slate-100 disabled:cursor-default disabled:opacity-50 dark:hover:bg-slate-800';
export const active = 'bg-sky-50 text-sky-800 dark:bg-sky-950 dark:text-sky-200';
export const sessionCount = (total: number) => count(total) + (total === 1 ? ' session' : ' sessions');
export const coverage = (measured: number, total: number) => count(measured) + ' of ' + sessionCount(total);

export const metricHints = {
  title: 'Personal, unarchived sessions active within the selected days. Totals include all pages.',
  recent: 'The later of session creation and the last message, in your local time.',
  input: 'Input tokens include cached input over the full session. Missing counts sort after measured values by remote context, total tokens, then recent activity.',
  context: 'Remote context counts bytes the site sent during the selected days. Open a size to check receipt and feedback.',
  tokens: 'Full-session input plus output, using reported totals when available. Partial totals omit events with insufficient counts.',
  timed: 'Measured time includes waiting. Overlapping action intervals count once within each session.',
  waiting: 'Recorded waits for responses, queues, retries, tools, agents, decisions or sleep. Overlaps count once per session.',
  tools: 'Recorded tool calls, including failed calls. A missing count means no tool calls were reported.',
  failures: 'Failed tool calls and model requests. A session with no tool or model records has no measured failure count.',
  retries: 'Explicitly recorded API retries. Without a retry record the count is unknown.',
} satisfies Record<StatsSort, string>;

export const detailHints = {
  elapsed: 'Time from the earliest to the latest recorded event, including gaps.',
  unmeasured: 'Elapsed time with no timed action. A gap does not establish that the session was idle.',
  waitShare: 'Waiting as a share of measured time for sessions with both timings. A zero duration has no defined share.',
  cached: 'Input tokens the provider served from cache. Already included in input.',
  output: 'Output tokens reported for the full session, including reasoning tokens.',
  reasoning: 'Reasoning tokens reported separately by the provider. Already included in output.',
  measured: 'A dash means no measurement was recorded. Only measured hides missing values and keeps recorded zeros.',
};
