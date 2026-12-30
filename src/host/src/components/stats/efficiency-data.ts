import type { EfficiencyMetrics, TimingSamples } from '@/lib/stats-overview';
import { share } from './chart-data';
import { count, coverage, detailHints, duration } from './display';

export type Rates = { fresh: string; cached: string; output: string };

export function parseRate(raw: string) {
  const text = raw.trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(text)) return null;
  const rate = Number(text);
  return Number.isFinite(rate) && (rate !== 0 || !/[1-9]/.test(text)) ? rate : null;
}

// Never derive a price from independently summed counters. Missing cached
// input is unknown, even when a total and both parent counters are present.
export function estimateCost({ complete, usage_events }: EfficiencyMetrics, rates: Rates) {
  if (!Number.isSafeInteger(complete.count) || complete.count <= 0 || complete.count > usage_events) return null;
  let cost = 0;
  for (const key of ['fresh', 'cached', 'output'] as const) {
    const rate = parseRate(rates[key]);
    const tokens = complete[key];
    if (rate === null || tokens === null || !Number.isSafeInteger(tokens) || tokens < 0) return null;
    const amount = tokens / 1_000_000 * rate;
    if (amount === 0 && rate && tokens) return null;
    cost += amount;
  }
  return Number.isFinite(cost) ? cost : null;
}

const sample = (n: number, total: number, unit: string) =>
  count(n) + ' of ' + count(total) + ' ' + unit + (total === 1 ? '' : 's');

function latency(label: string, values: TimingSamples, help: string) {
  const { count: measured, reported, p50_ms, p95_ms } = values;
  return {
    label, value: duration(p50_ms), n: measured,
    help: help + ' The median is the middle duration. The 95th percentile (p95) shows the slower end.',
    detail: measured ? 'Median · ' + duration(p95_ms) + ' at p95' : 'Median and p95 unavailable',
    sample: sample(measured, reported, 'record') + ' timed and complete',
  };
}

export function figures(m: EfficiencyMetrics) {
  const { cache, output, waiting, failures, compactions, coverage: spans } = m;
  const fresh = cache.input !== null && cache.cached !== null ? cache.input - cache.cached : null;
  const paired = sample(cache.count, m.usage_events, 'usage event');
  return [
    { label: 'Cache share', value: share(cache.cached, cache.input) ?? 'Unmeasured', n: cache.count,
      help: 'Cached tokens divided by input for events reporting both counts. A zero input count has no defined share.',
      detail: cache.count ? count(cache.cached) + ' cached of ' + count(cache.input) + ' input tokens' : 'No paired input counts',
      sample: paired },
    { label: 'Fresh input', value: count(fresh), n: cache.count,
      help: 'Input minus cached tokens for events reporting both counts.', detail: null, sample: paired },
    { label: 'Output', value: count(output.tokens), n: output.count,
      help: detailHints.output, detail: null, sample: sample(output.count, m.usage_events, 'usage event') },
    latency('Turn duration', m.turns, 'Completed turns with a recorded duration, including waits.'),
    latency('Time to first token', m.ttft, 'Only explicit, completed first-token timings qualify.'),
    { label: 'Wait share', value: share(waiting.wait_ms, waiting.timed_ms) ?? 'Unmeasured', n: waiting.count,
      help: detailHints.waitShare,
      detail: waiting.count ? duration(waiting.wait_ms) + ' waiting in ' + duration(waiting.timed_ms) + ' measured' : 'No paired time measurements',
      sample: coverage(waiting.count, m.sessions) },
    { label: 'Failures', value: count(failures.count), n: failures.known,
      help: 'Failed tool and model operations among records marked complete or failed.',
      detail: null, sample: sample(failures.known, failures.reported, 'record') + ' complete or failed' },
    { label: 'Compactions', value: count(compactions.count), n: compactions.count ?? 0,
      help: 'Completed context compactions. The count is unknown without a completion record.',
      detail: null, sample: coverage(compactions.sessions, m.sessions) + ' with a record' },
    { label: 'Unmeasured time', value: duration(spans.unmeasured_ms), n: spans.count,
      help: detailHints.unmeasured,
      detail: spans.elapsed_ms === null ? 'No session spans' : 'In ' + duration(spans.elapsed_ms) + ' of elapsed time',
      sample: coverage(spans.count, m.sessions) + ' with known spans' },
  ];
}
