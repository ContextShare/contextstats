import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { validActionDetails } from '@/lib/action-detail-contract.mjs';
import { nativeId } from '../launch-parent';

export const STATS_BODY_BYTES = 256 * 1024;
export const STATS_PAGE_SIZE = 200;
export const STATS_SESSION_LIMIT = 50_000;
export const statsKey = z.string().length(64).regex(/^[a-f0-9]+$/);
const count = z.number().int().min(0).max(2_147_483_647);
const timestamp = z.number().int().min(946684800000).max(4102444800000);

const usage = z.object({
  input: count.optional(),
  output: count.optional(),
  cached: count.optional(),
  reasoning: count.optional(),
  total: count.optional(),
}).strict().refine(({input, output, cached, reasoning, total}) => {
  if ([input, output, cached, reasoning, total].every(v => v === undefined)) return false;
  if (cached !== undefined && input !== undefined && cached > input) return false;
  if (reasoning !== undefined && output !== undefined && reasoning > output) return false;
  if (total === undefined) return true;
  if (input !== undefined && output !== undefined) return total === input + output;
  return total >= (input ?? cached ?? 0) + (output ?? reasoning ?? 0);
});

const actionDetail = z.object({
  name: z.string().min(1).max(64),
  commands: z.array(z.string().max(48)).min(1).max(6).optional(),
  sources: z.array(z.string().max(300)).min(1).max(4).optional(),
}).strict().refine(validActionDetails);

export const statsEvent = z.object({
  key: statsKey,
  kind: z.enum(['message', 'round', 'model', 'tool']),
  state: z.enum(['running', 'complete', 'failed', 'cancelled', 'unknown']),
  message_key: z.string().max(200).regex(/^[a-f0-9]{64}:[0-9]+$/),
  sequence: count,
  round_key: statsKey.optional(),
  start_ms: timestamp.optional(),
  end_ms: timestamp.optional(),
  duration_ms: z.number().int().min(0).max(2_678_400_000).optional(),
  tool: z.enum([
    'exec_command', 'write_stdin', 'apply_patch', 'read_file', 'list_dir', 'search', 'web',
    'browser', 'agent', 'approval', 'plan', 'mcp', 'image', 'other',
  ]).optional(),
  action: z.enum([
    'agent_wait', 'command_poll', 'user_wait', 'sleep',
    'tool_to_response', 'response_elapsed', 'model_wait', 'turn_ttft', 'api_retry', 'streaming', 'queue', 'compaction', 'idle',
  ]).optional(),
  detail: actionDetail.optional(),
  usage: usage.optional(),
}).strict().refine(e => {
  if ((e.kind === 'tool') !== (e.tool !== undefined)) return false;
  if (e.detail && (e.kind !== 'tool' || (e.detail.sources && e.tool !== 'web'))) return false;
  if (e.usage && e.kind !== 'model' && e.kind !== 'message') return false;
  if (e.action !== undefined) {
    // A response interval may have its own counters. Its component phases
    // never carry additional tokens. An untimed compaction remains a point.
    if (e.action === 'agent_wait') { if (e.tool !== 'agent') return false; }
    else if (e.action === 'command_poll') { if (e.tool !== 'write_stdin') return false; }
    else if (e.action === 'user_wait') { if (e.tool !== 'approval') return false; }
    else if (e.action === 'sleep') {
      if (e.tool !== 'other' || e.state !== 'complete' || e.start_ms === undefined || e.end_ms === undefined) return false;
    } else if (e.action === 'response_elapsed' || e.action === 'tool_to_response') {
      if (e.kind !== 'model' || e.start_ms === undefined || e.end_ms === undefined) return false;
      if (e.action === 'tool_to_response' && e.usage) return false;
    } else {
      if (e.kind !== 'model' || e.usage) return false;
      const interval = [e.start_ms, e.end_ms, e.duration_ms].filter(t => t !== undefined).length >= 2;
      const marker = e.action === 'compaction' && e.state === 'complete' && e.end_ms !== undefined;
      if (!interval && !marker) return false;
    }
  }
  if (e.kind === 'round' && e.round_key !== undefined && e.round_key !== e.key) return false;
  if (e.start_ms !== undefined && e.end_ms !== undefined) {
    if (e.end_ms < e.start_ms) return false;
    if (e.duration_ms !== undefined && e.duration_ms !== e.end_ms - e.start_ms) return false;
  }
  return true;
});
export type StatsEvent = z.infer<typeof statsEvent>;

export const statsUpload = z.object({
  native_id: nativeId,
  adapter: z.enum(['codex','opencode']).optional(),
  run_id: z.string().uuid(),
  fingerprint: statsKey,
  events: z.array(statsEvent).min(1).max(200),
}).strict().refine(body => (body.adapter === 'opencode') === body.native_id.startsWith('ses_') &&
  new Set(body.events.map(event => event.key)).size === body.events.length);
export type StatsUpload = z.infer<typeof statsUpload>;

// A legacy wrapper had a generic label. Only documented native operations
// can refine it, and an already identified operation cannot change identity.
function refinesLegacyTool(legacy: StatsEvent, detailed: StatsEvent) {
  if (legacy.tool !== 'other' || legacy.action !== undefined || legacy.detail !== undefined) return false;
  if ((detailed.tool === 'agent' && detailed.action === 'agent_wait') ||
      (detailed.tool === 'approval' && detailed.action === 'user_wait')) return true;
  const name = detailed.detail?.name;
  if (!name) return false;
  if (name.startsWith('mcp__') || name === 'mcp') return detailed.tool === 'mcp' || detailed.tool === 'browser';
  if (name.startsWith('collaboration.') || name.startsWith('multi_agent_v1.')) return detailed.tool === 'agent';
  return (name === 'exec_command' && detailed.tool === 'exec_command') ||
    (name === 'apply_patch' && detailed.tool === 'apply_patch') ||
    (name === 'functions.wait' && detailed.tool === 'write_stdin') ||
    (/^(?:(?:message_user|functions)\.)?(?:request_user_input_async|send_message_to_user_async)$/.test(name) &&
      detailed.tool === 'approval');
}

// Earlier clients stamped a response at token_count, which can arrive after
// a long tool execution. Replace only that point with an earlier interval
// backed by the same counters. Legacy replay cannot move it forward again.
function responsePoint(point: StatsEvent, interval: StatsEvent) {
  return point.kind === 'model' && !point.action && point.usage && point.start_ms === undefined &&
    point.duration_ms === undefined && interval.action === 'response_elapsed' &&
    point.end_ms !== undefined && interval.end_ms !== undefined && point.end_ms >= interval.end_ms &&
    isDeepStrictEqual(point.usage, interval.usage);
}

/** A replay may enrich an in-progress record. Never erase a reported value,
 * change the anchor, count a key twice, or replace a terminal outcome. */
export function mergeStatsEvent(old: StatsEvent, update: StatsEvent): StatsEvent | null {
  if (old.tool !== update.tool && !refinesLegacyTool(old, update) && !refinesLegacyTool(update, old)) return null;
  // Live OpenCode sources may be absent from restored context. Missing
  // fields can fill in, but a second writer cannot relabel the same call.
  if (old.detail && update.detail) {
    for (const field of ['name', 'commands', 'sources'] as const) {
      if (old.detail[field] !== undefined && update.detail[field] !== undefined &&
          !isDeepStrictEqual(old.detail[field], update.detail[field])) return null;
    }
  }
  if (responsePoint(old, update)) old = {...old, end_ms: update.end_ms};
  else if (responsePoint(update, old)) update = {...update, end_ms: old.end_ms};
  for (const field of ['key', 'kind', 'message_key', 'sequence', 'round_key', 'action', 'start_ms', 'end_ms', 'duration_ms'] as const) {
    if (old[field] !== undefined && update[field] !== undefined && old[field] !== update[field]) return null;
  }
  for (const field of ['input', 'output', 'cached', 'reasoning', 'total'] as const) {
    if (old.usage?.[field] !== undefined && update.usage?.[field] !== undefined &&
        old.usage[field] !== update.usage[field]) return null;
  }
  let state = old.state;
  if (state === 'unknown' || (state === 'running' && update.state !== 'unknown')) state = update.state;
  else if (update.state !== 'unknown' && update.state !== 'running' && state !== update.state) return null;

  const merged = statsEvent.safeParse({
    ...old,
    ...Object.fromEntries(Object.entries(update).filter(([, value]) => value !== undefined)),
    state,
    ...(old.action === undefined ? {} : {action: old.action, ...(old.tool ? {tool: old.tool} : {})}),
    ...(old.detail ? {detail: {...update.detail, ...old.detail}, tool: old.tool} : {}),
    ...(old.usage || update.usage ? {usage: {...old.usage, ...update.usage}} : {}),
  });
  return merged.success ? merged.data : null;
}
