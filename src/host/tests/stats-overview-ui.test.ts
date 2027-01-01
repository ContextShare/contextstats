import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as touchCards from '@cdk/touch-card';
import { expectFragments, renderHtml } from './render-html';
import type { EfficiencyMetrics, StatsOverview } from '../src/lib/stats-overview';
import { Overview } from '../src/components/stats/overview';
import { checkOverview, contextPath, firstPage, overviewPath, readStats, timelineDays, timelinePath, timelineTask } from '../src/components/stats/query';
import { axisStep, linePath, projectLines, sectors, share, sumMeasured, utcDays } from '../src/components/stats/chart-data';
import { estimateCost, figures } from '../src/components/stats/efficiency-data';
import { detailHints, metricHints, pageRange } from '../src/components/stats/display';

const usage = { total: 100, input: 75, cached: 60, output: 25, reasoning: 10 };
const missing = { total: null, input: null, cached: null, output: null, reasoning: null };
const noGaps = { missing_total: 0, total_without_pair: 0, input_without_output: 0,
  output_without_input: 0, cached_without_input: 0, reasoning_without_output: 0 };

function sample(): StatsOverview {
  const overall: EfficiencyMetrics = {
    sessions: 11, usage_events: 1, cache: {count: 1, input: 75, cached: 60}, output: {count: 1, tokens: 25},
    complete: {count: 1, fresh: 15, cached: 60, output: 25},
    turns: {reported: 3, count: 2, p50_ms: 400, p95_ms: 760},
    ttft: {reported: 1, count: 1, p50_ms: 150, p95_ms: 150},
    failures: {reported: 2, known: 1, count: 0}, compactions: {count: null, sessions: 0},
    waiting: {count: 1, timed_ms: 1000, wait_ms: 1000},
    coverage: {count: 2, elapsed_ms: 1250, unmeasured_ms: 50},
  };
  return {
    ...firstPage, days: 7, total: 11, page: 2, has_more: false,
    efficiency: {overall, projects: [{id: 'private-reference', name: '<New>', earlier: null, recent: overall}]},
    sessions: [{
      id: 'session/example', title: 'A <draft>', project_name: 'Example project', context_bytes: 12288, last_active: '2026-01-01T10:00:00Z',
      elapsed_ms: 250, timed_ms: 200, wait_ms: null, unmeasured_ms: 50, tools: 1, failures: 0, retries: null, usage: missing,
      partial: noGaps,
    }],
    summary: {
      usage, timed_ms: 1200, wait_ms: 1000, paired: { count: 1, timed_ms: 1000, wait_ms: 1000 },
      partial: noGaps,
      coverage: { timed: 2, waiting: 1, total: 1, input: 1, output: 1, cached: 1, reasoning: 1 },
    },
    actions: [
      { lane: 'command', count: 2, timed: 2, duration_ms: 1000 },
      { lane: 'agent_wait', count: 1, timed: 1, duration_ms: 1000 },
      { lane: 'messages', count: 1, timed: 0, duration_ms: null },
    ],
    trend: {
      start_day: '2025-12-29', end_day: '2026-01-04',
      projects: [
        { id: null, name: 'Unassigned', days: [{ day: '2026-01-01', usage: { ...missing, total: 0 } }] },
        { id: 'private-reference', name: '<New>', days: [{ day: '2025-12-31', usage }] },
      ],
    },
  };
}

describe('Private Stats reads', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it('rejects a changed reader or superseded request even during body parsing', async () => {
    const doc = {cookie: ''};
    const controller = new AbortController();
    const check = vi.fn();
    const read = () => readStats('/api/v1/stats/forest', controller.signal, check);
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({tasks: [], references: []}));
    vi.stubGlobal('document', doc);
    vi.stubGlobal('fetch', fetch);
    expect(await read()).toBe('forbidden');
    doc.cookie = '__Host-pcp_csrf=first';
    let token = 'admin';
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', {getItem: () => token});
    expect(await read()).toBe('forbidden');
    expect(fetch).not.toHaveBeenCalled();
    token = '';
    const first = await read();
    expect(fetch).toHaveBeenCalledWith('/api/v1/stats/forest', {
      signal: controller.signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    });
    fetch.mockResolvedValueOnce({ok: true, json: async () => { doc.cookie = '__Host-pcp_csrf=other'; return {}; }});
    expect(await read()).toBe('forbidden');
    expect(typeof first === 'object' && !first.current()).toBe(true);
    fetch.mockResolvedValueOnce({ok: true, json: async () => { controller.abort(); return {}; }});
    expect(await read(), 'canceled while parsing').toBeUndefined();
    expect(await read(), 'canceled before fetch').toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('distinguishes inaccessible reports from offline and malformed replies', async () => {
    vi.stubGlobal('document', {cookie: '__Host-pcp_csrf=first'});
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const read = () => readStats(overviewPath(7, firstPage), new AbortController().signal,
      (data: StatsOverview) => checkOverview(data, 7, firstPage));
    for (const [status, reason] of [[401,'expired'],[403,'forbidden'],[404,'missing']] as const) {
      fetch.mockResolvedValueOnce(new Response(null, {status}));
      expect(await read()).toBe(reason);
    }
    fetch.mockResolvedValueOnce(Response.json({disabled: true})).mockResolvedValueOnce(Response.json({})).mockRejectedValueOnce(Error());
    expect(await read()).toBe('disabled');
    expect(await read()).toBe('failed');
    expect(await read()).toBe('failed');
  });
});

describe('Stats overview projections', () => {
  it('keeps the task scope on timeline links and distinguishes malformed filters from absent ones', () => {
    const url = new URL(timelinePath('session', 90, 'task:1'), 'https://pcp.test');
    expect(timelineTask(url.searchParams)).toBe('task:1');
    expect(timelineDays(url.searchParams)).toBe(90);
    const context = new URL(contextPath('session&stats_task=other', 7, 'task:1'), 'https://pcp.test');
    expect(context.searchParams.get('session')).toBe('session&stats_task=other');
    expect(context.searchParams.get('stats_view')).toBe('context');
    expect(timelineTask(context.searchParams)).toBe('task:1');
    expect(timelineDays(context.searchParams)).toBe(7);
    expect(timelineTask(new URLSearchParams())).toBeUndefined();
    for (const id of ['', '.', '..', 'a/b', 'a%26b', 'a&stats_task=b', 'a&stats_task=a', 'x'.repeat(161)]) {
      expect(timelineTask(new URLSearchParams('stats_task=' + id))).toBeNull();
    }
  });

  it('keeps the selected context window and rejects ambiguous or unsupported timeline values', () => {
    for (const days of [7, 30, 90]) {
      const path = timelinePath('session&stats_days=15', days);
      const query = new URL(path, 'https://pcp.test').searchParams;
      expect(query.get('session')).toBe('session&stats_days=15');
      expect(timelineDays(query)).toBe(days);
      expect(query.getAll('stats_days')).toEqual(days === 30 ? [] : [String(days)]);
    }
    expect(timelineDays(new URLSearchParams('stats_days=30'))).toBe(30);
    for (const value of ['', '07', '7.0', '90days', '1e1', '365', '-7', '7&stats_days=90', '90&stats_days=90']) {
      expect(timelineDays(new URLSearchParams('stats_days=' + value))).toBe(30);
    }
    expect(timelinePath('session', 365)).toBe('/dashboard?session=session&stats=1');
  });

  it('uses only complete event counts and all three explicit decimal rates for a what-if estimate', () => {
    const metrics = sample().efficiency.overall;
    const rates = {fresh: '2', cached: '.5', output: '10'};
    // 15 fresh, 60 cached, 25 output. Extra incomplete events are unpriced.
    metrics.usage_events = 4;
    metrics.output.tokens = 3000;
    metrics.cache.input = 2000;
    expect(estimateCost(metrics, rates)).toBeCloseTo(310 / 1_000_000, 12);
    expect(estimateCost(metrics, {fresh: '0', cached: '0.0', output: '0'})).toBe(0);
    for (const bad of ['', ' ', '-1', '1e3', '1,2', '1.', '1.2.3', 'NaN', 'Infinity', '9'.repeat(400)]) {
      for (const key of ['fresh', 'cached', 'output']) {
        expect(estimateCost(metrics, {...rates, [key]: bad})).toBeNull();
      }
    }
    metrics.complete = {count: 1, fresh: 0, cached: 0, output: 0};
    expect(estimateCost(metrics, rates)).toBe(0);
    expect(estimateCost(metrics, {...rates, cached: ''})).toBeNull();
    for (const invalid of [null, -1, Number.MAX_SAFE_INTEGER + 1]) {
      metrics.complete.fresh = invalid;
      expect(estimateCost(metrics, rates)).toBeNull();
    }
    metrics.complete = {count: 0, fresh: null, cached: null, output: null};
    expect(estimateCost(metrics, rates)).toBeNull();
  });

  it('distinguishes zero numerators, missing denominators and partial coverage', () => {
    const metrics = sample().efficiency.overall;
    const get = (label: string) => figures(metrics).find(item => item.label === label)!;
    expect(get('Cache share').value).toBe('80%');
    expect(get('Fresh input').value).toBe('15');
    expect(get('Wait share').value).toBe('100%');
    expect(get('Compactions').value).toBe('Unmeasured');
    expect(get('Failures').value).toBe('0');
    metrics.waiting.wait_ms = 0;
    metrics.cache.cached = 0;
    expect(get('Cache share').value).toBe('0%');
    expect(get('Wait share').value).toBe('0%');
    metrics.waiting.timed_ms = 0;
    metrics.cache.input = 0;
    expect(get('Cache share').value).toBe('Unmeasured');
    expect(get('Fresh input').value).toBe('0');
    expect(get('Wait share').value).toBe('Unmeasured');
  });

  it('uses the displayed spans as denominator and renders single, missing, zero and very small shares honestly', () => {
    const result = sectors([1000, 1000, null, 0]);
    expect(result.total).toBe(2000);
    expect(share(1000, result.total)).toBe('50%');
    expect(result.paths.slice(-2)).toEqual([null, null]);
    expect(result.paths[0]).not.toEqual(result.paths[1]);
    expect(sectors([null, 0]).total).toBe(0);
    expect(sectors([null, null]).total).toBeNull();
    expect(sectors([5]).paths[0]?.match(/A91/g)).toHaveLength(2);
    expect(share(0, 50)).toBe('0%');
    expect(share(null, 50)).toBeNull();
    expect(share(1, 5000)).toBe('<0.1%');
    expect(share(4999, 5000)).toBe('>99.9%');
    expect(share(0, 0)).toBeNull();
  });

  it('keeps UTC dates aligned across year boundaries and never draws a line across a missing day', () => {
    const { trend, days } = sample();
    const dates = utcDays(trend, days);
    expect(dates).toEqual(['2025-12-29', '2025-12-30', '2025-12-31', '2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04']);
    const lines = projectLines(trend, dates, 'total');
    expect(lines.map(line => line.name)).toEqual(['<New>', 'No project']);
    expect(lines[0].values).toEqual([null, null, 100, null, null, null, null]);
    expect(lines[1].values[3]).toBe(0);
    expect(lines[1].total).toBe(0);
    expect(projectLines(trend, dates, 'cached').map(line => line.total)).toEqual([60, null]);
    expect(sumMeasured([null])).toBeNull();
    expect(linePath([null, 1, 0, null, 3], i => i * 20, v => 100 - v)).toBe('M20 99L40 100M80 97');
    for (const max of [0, 1, 4, 576, 10000, 1000000000]) {
      expect(axisStep(max)).toBeGreaterThan(0);
      expect(axisStep(max) * 4).toBeGreaterThanOrEqual(max);
    }
  });

  it('keeps project labels distinct across measures without exposing project identifiers', () => {
    const { trend, days } = sample();
    const dates = utcDays(trend, days);
    const row = trend.projects[1];
    trend.projects.push({ ...row, id: 'private-other', days: [] },
      { ...row, id: 'private-third', name: '<New> (project 1)' },
      { ...row, id: 'private-fourth', name: 'No project' });
    const labels = (measure: 'total' | 'input') =>
      new Map(projectLines(trend, dates, measure).map(line => [line.id, line.name]));
    const initial = labels('total');
    expect(new Set(initial.values()).size).toBe(trend.projects.length);
    expect(initial.get(null)).toBe('No project');
    expect([...initial.values()].join()).not.toContain('private');
    trend.projects.reverse();
    const next = labels('input');
    for (const [id, name] of initial) expect(next.get(id)).toBe(name);
  });

  it('sends sort and pagination to the server and accepts an enforced last page after a session disappears', () => {
    expect(pageRange(1, 5, 5)).toBe('1–5');
    expect(pageRange(3, 5, 2)).toBe('11–12');
    expect(pageRange(2, 25, 1)).toBe('26–26');
    const byContext={...firstPage,sort:'context' as const,measured:true};
    expect(overviewPath(7, byContext)).toBe('/api/v1/stats?days=7&sort=context&order=desc&measured=1');
    const report={...sample(),...byContext,compared:1};
    expect(()=>checkOverview(report,7,byContext)).not.toThrow();
    expect(()=>checkOverview({...report,compared:12},7,byContext)).toThrow();
    expect(overviewPath(7, firstPage)).toBe('/api/v1/stats?days=7&sort=input&order=desc');
    expect(overviewPath(7, {...firstPage,sort:'recent'})).toBe('/api/v1/stats?days=7');
    expect(overviewPath(90, { sort: 'tokens', order: 'asc', page: 3, limit: 25 }))
      .toBe('/api/v1/stats?days=90&page=3&limit=25&sort=tokens&order=asc');
    const data = sample();
    const query = { ...firstPage, page: 3 };
    expect(() => checkOverview(data, 7, query)).not.toThrow();
    expect(() => checkOverview({ ...data, page: 1 }, 7, query)).toThrow();
    expect(() => checkOverview(data, 30, query)).toThrow();
    expect(() => checkOverview({...data, total: 12}, 7, query)).toThrow();
    expect(() => checkOverview(data, 7, { ...query, sort: 'timed' })).toThrow();
    data.trend.projects[0].days[0].day = '2025-11-30';
    expect(() => checkOverview(data, 7, query)).toThrow();
  });
});

describe('Stats overview markup', () => {
  afterAll(() => { vi.unstubAllGlobals(); });
  const render = (data: StatsOverview) =>
    renderHtml(Overview, { data, pending: false, change: vi.fn() });

  function renderCards(data: StatsOverview) {
    // Server rendering defaults to the desktop snapshot. Override just the
    // breakpoint so these checks exercise the real CDK disclosure markup.
    const layout = vi.spyOn(touchCards, 'useCards').mockReturnValue(true);
    try {
      return render(data).split('aria-label="Session comparison"')[1].split('<tbody')[1].split('</tbody>')[0];
    } finally {
      layout.mockRestore();
    }
  }

  it('separates column resizing, sorting and contextual help on desktop without duplicate row controls', () => {
    const data = sample();
    data.sessions[0].usage = usage;
    const html = render(data);
    const table = html.split('aria-label="Session comparison"')[1].split('</table>')[0];
    const head = table.split('</thead>')[0];
    const rows = table.split('<tbody')[1];
    expect(head).toContain('lg:table-header-group');
    for (const label of ['Session', 'Last active', 'Input tokens', 'Remote context', 'Total tokens']) {
      expect(head).toContain('aria-label="Sort by ' + label.toLowerCase() + '"');
      expect(head).toContain('aria-label="About ' + label + '"');
      expect(head).toContain('role="separator" aria-label="Resize ' + label + ' column"');
      expect(rows).not.toContain('aria-label="About ' + label + '"');
    }
    expect(head).not.toContain('Resize Failures column');
    expect(head).toMatch(/aria-label="Sort by input tokens"[^]*?<\/button><span[^>]*><button[^>]*aria-label="About Input tokens"/);
    expectFragments(rows, 'aria-label="View timeline"', 'aria-label="Details"');
    expect(rows).toContain('href="/dashboard?session=session%2Fexample&amp;stats=1&amp;stats_days=7&amp;stats_view=context"');
    expect(rows).not.toContain('<summary');
    expect(rows).not.toContain('role="separator"');
    expect(html).not.toMatch(/How to read metrics|role="tooltip"|Input tokens include cached input|The median is the middle/);
    for (const label of ['session sorting', 'Only measured', 'Recorded tokens', 'Time by action', 'Token use',
      'Tokens by project', 'Efficiency', 'Time to first token', 'Rates per million tokens']) {
      expect(html).toContain('aria-label="About ' + label + '"');
    }
  });

  it('labels each touch measurement, explains the reported components and keeps the context link outside the disclosure button', () => {
    const data = sample();
    data.sessions[0].usage = usage;
    const rows = renderCards(data);
    expect(rows.match(/<summary\b/g)).toHaveLength(3);
    expectFragments(rows, 'aria-label="About Last active"', 'aria-label="View timeline"', 'aria-label="Details"',
      'Input tokens', 'Remote context', 'Total tokens', metricHints.input, metricHints.context, metricHints.tokens,
      'Cached input · <strong>60</strong>', 'Output · <strong>25</strong>', 'Reasoning output · <strong>10</strong>');
    const remote = rows.split('data-metric="context"')[1].split('</td>')[0];
    expect(remote.split('</summary>')[0]).not.toContain('<a ');
    expect(remote.split('</summary>')[1]).toContain('href="/dashboard?session=session%2Fexample&amp;stats=1&amp;stats_days=7&amp;stats_view=context"');
  });

  it('keeps measured zeros, partial totals and missing breakdowns distinct in touch cards', () => {
    const data = sample();
    const row = data.sessions[0];
    row.usage = { ...missing, input: 0, cached: 0, total: 5 };
    row.context_bytes = null;
    row.wait_ms = 0;
    row.partial = { ...noGaps, missing_total: 1 };
    const rows = renderCards({ ...data, sort: 'waiting' });
    expectFragments(rows, 'Cached input · <strong>0</strong>', 'Share of measured time · <strong>0%</strong>', 'Partial');
    expect(rows).not.toMatch(/data-metric="context"|Output · <strong>|Reasoning output · <strong>/);
    row.timed_ms = 0;
    expect(renderCards({ ...data, sort: 'waiting' })).not.toContain('Share of measured time');
  });

  it('explains measurement scope, gaps and reported zeros even when a column is omitted', () => {
    expect(metricHints.input).toContain('cached input over the full session');
    expect(metricHints.input).toContain('remote context, total tokens, then recent activity');
    expect(metricHints.context).toContain('selected days');
    expect(metricHints.tokens).toContain('Partial totals');
    expect(metricHints.timed).toContain('Overlapping action intervals count once');
    expect(detailHints.measured).toContain('recorded zeros');
    expect(detailHints.unmeasured).toContain('idle');
    const html = render({...sample(),...firstPage,sort:'context',measured:true,compared:0,sessions:[]});
    expectFragments(html, 'aria-label="About session sorting"', 'aria-label="About Only measured"');
    expect(html).not.toContain('aria-label="Resize Remote context column"');
  });

  it('shows percentiles, sample sizes, sparse warnings and empty rates without offering estimates for incomplete counts', () => {
    const data = sample();
    const html = render(data);
    expectFragments(html,
      'Time to first token', '400 ms', '760 ms at p95', '2 of 3 records timed and complete',
      'Sparse', '50 ms', 'Compare similar work', 'both halves',
      'What-if calculator', 'Enter all three rates',
    );
    expect(html).not.toContain('Estimate ·');
    data.efficiency.overall.complete = {count: 0, fresh: null, cached: null, output: null};
    const missing = render(data);
    expect(missing).toContain('No estimate is available');
    expect(missing).not.toContain('Uncached input rate');
  });

  it('promotes selected metrics and actionable failures and hides unrelated counters', () => {
    const data=sample();
    const row=data.sessions[0];
    row.project_name=null;
    row.retries=0;
    const report=render(data);
    const original=report.split('aria-label="Session comparison"')[1].split('</table>')[0];
    expect(report).toContain('No project');
    expect(original).not.toContain('No project');
    expect(original).not.toMatch(/data-metric="(tools|timed|failures|retries)"|Unassigned|Activity unknown|Recording unverified/);
    expect(original).toContain('data-metric="context"');
    expect(render({...data, sort:'tools'})).toContain('data-metric="tools"');
    expect(render({...data, sort:'retries'})).toContain('data-metric="retries"');
    row.failures=1;
    expect(render(data)).toContain('data-metric="failures"');
  });

  it('omits missing time summaries and preserves a reported zero', () => {
    const data = sample();
    data.summary.timed_ms = null;
    data.summary.wait_ms = null;
    data.summary.usage = {...missing,total:0};
    const totals = render(data).split('aria-label="Session totals"')[1].split('</section>')[0];
    expect(totals).not.toMatch(/Unmeasured|Measured time|Time waiting/);
    expect(totals).toMatch(/Recorded tokens[^]*?>0</);
    data.summary.usage = missing;
    expect(render(data)).not.toContain('aria-label="Session totals"');
  });

  it('keeps an unmeasured ranking out of the table until requested', () => {
    const html=render({...sample(),...firstPage,sort:'context',measured:true,compared:0,sessions:[]});
    expectFragments(html, 'Only measured', 'No measurements for this window');
    expect(html).not.toContain('aria-label="Session pages"');
    expect(html).not.toContain('aria-label="Sessions per page"');
  });

  it('presents full-window totals, pie controls and links while displaying a later table page', () => {
    const html = render(sample());
    expectFragments(html,
      '11–11 of 11 sessions', '12 KiB', 'Sort by remote context',
      '1 of 11 sessions', 'Commands · 1 s · 50%', 'Input · 75 · 75%',
    );
    expect(html.match(/data-slice=/g)).toHaveLength(4);
    expect(html).toContain('Cached input · 60');
    expect(html).not.toContain('Partial token coverage');
    expectFragments(html, 'aria-label="Inspect token day"', 'Sorted by input tokens, descending.');
    expect(html).not.toContain('data-metric="input"');
    const ranked = render({...sample(),sort:'context'});
    expect(ranked).toMatch(/aria-sort="descending"[^>]*><button[^>]*aria-label="Sort by remote context"/);
    expectFragments(html, 'href="/dashboard?session=session%2Fexample&amp;stats=1&amp;stats_days=7"',
      'A &lt;draft&gt;', '&lt;New&gt;');
    expect(html).not.toContain('private-reference');
  });

  it('explains missing paired counters even when input plus output equals the recorded total', () => {
    const data = sample();
    data.trend.projects = [];
    data.summary.usage = { input: 10, output: 10, cached: 95, reasoning: 60, total: 20 };
    data.summary.partial = { ...noGaps, missing_total: 2, cached_without_input: 1, reasoning_without_output: 1 };
    data.sessions[0].usage = data.summary.usage;
    data.sessions[0].partial = data.summary.partial;
    const html = render(data);
    expectFragments(html,
      'Input · 10 · 50%', 'Cached input · 95', 'Partial token coverage',
      '1 event with cached tokens and no input count', '1 event with reasoning tokens and no output count',
      '2 events without a reported or calculable total', '1 of 11 sessions · Partial',
    );
    expect(html).toMatch(/data-metric="tokens"[^]*?>20<[^]*?>Partial</);
  });

  it('keeps unmeasured days, token categories and actions distinct from an empty session window', () => {
    const data = sample();
    data.trend.projects = [];
    data.actions = [];
    data.summary.usage = missing;
    const html = render(data);
    expectFragments(html, 'No dated measurements', 'No actions recorded.', 'Unmeasured');
    expect(html).not.toContain('additional tokens');
    expect(html).not.toContain('data-slice=');
    const empty = render({ ...data, page: 1, sessions: [], total: 0 });
    expect(empty).toContain('No recent personal sessions');
    expect(empty).not.toContain('View timeline');
  });

  it('explains the measured difference between plotted tokens and the active session totals', () => {
    const data = sample();
    data.summary.usage = {...usage, total: 125};
    const html = render(data);
    expectFragments(html, '100</strong> tokens plotted', '25 additional tokens are in the session totals');
    data.trend.projects = [];
    expect(render(data)).toContain('125 additional tokens are in the session totals');
  });
});
