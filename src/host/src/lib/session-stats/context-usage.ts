import { oidcMember } from '@/lib/oidc-access';
import { sql } from 'drizzle-orm';
import { componentAvailable } from '../component-settings';
import { db } from '../db';
import { LifecycleError } from '../session-writer-lock';
import {
  contextThresholds as thresholds, contextPageSize, warningPageSize, type ContextUsage, type ContextWarning,
} from './context-usage-contract';

type Scope = {
  sessionId: string | null; taskId: string | null; days: number;
  warningPage?: number; sessionPage?: number; retrievalPage?: number;
};
type Aggregate = Omit<ContextUsage, 'days' | 'status' | 'reasons'> & Record<ContextWarning, boolean | null>;

function eligibleSession(ownerId: string) {
  return sql`s.owner_user_id=${ownerId} AND NOT s.archived AND s.class<>'group' AND s.mode<>'locked'`;
}

// The comparison and retrieval report must agree on both the owner and
// which events count, including zero-byte refreshes and partial old records.
export function contextMeasurements(ownerId: string, scope: Scope, options: {receipts?: boolean; activeOnly?: boolean}) {
  const {receipts, activeOnly} = options;
  const eligible = eligibleSession(ownerId);
  const {days, sessionId, taskId} = scope;
  // Older hosts record traffic without a receipt table. Keep those reads
  // and never infer client acknowledgement from a successful response.
  const receiptJoin = receipts ? sql`
    LEFT JOIN context_retrievals r ON r.event_id=e.id AND r.owner_id=${ownerId}
      AND r.session_id=e.session_id AND r.task_id=home.id AND e.details_json->'v'='3'::jsonb
      AND (r.received_at IS NULL OR r.received_at BETWEEN e.created_at AND now())` : sql``;
  const receiptFields = receipts ? sql`
    r.event_id IS NOT NULL AS tracked,r.received_at,r.method,
    CASE WHEN r.received_at IS NOT NULL THEN r.definition_included END AS definition_included,
    CASE WHEN r.received_at IS NOT NULL THEN r.history_included END AS history_included,
    CASE WHEN r.received_at IS NOT NULL THEN r.rules_included END AS rules_included,
    CASE WHEN r.feedback IN ('useful','not_useful') AND r.feedback_at BETWEEN r.received_at AND now()
      THEN r.feedback END AS feedback,
    CASE WHEN r.feedback IN ('useful','not_useful') AND r.feedback_at BETWEEN r.received_at AND now()
      THEN r.feedback_at END AS feedback_at` : sql`
    false AS tracked,NULL::timestamptz AS received_at,NULL::text AS method,NULL::boolean AS rules_included,
    NULL::boolean AS definition_included,NULL::boolean AS history_included,
    NULL::text AS feedback,NULL::timestamptz AS feedback_at`;
  return sql`
    WITH raw AS MATERIALIZED (
      SELECT e.id AS event_id,e.session_id,e.created_at,e.details_json AS d,${receiptFields}
      FROM events e JOIN sessions s ON s.id=e.session_id
      JOIN tasks home ON home.id=e.details_json->>'task_id' AND home.owner_user_id=${ownerId}
      ${receiptJoin}
      WHERE ${eligible} AND e.action='context.usage' AND e.actor=${'user:'+ownerId}
        AND e.created_at BETWEEN now()-${days}::int*interval '24 hours' AND now()
        ${activeOnly ? sql`AND e.session_id IN (SELECT id FROM cohort)` : sql``}
        ${sessionId ? sql`AND e.session_id=${sessionId}` : sql``}
        ${taskId ? sql`AND home.id=${taskId}` : sql``}
        AND e.details_json->'v' IN ('1'::jsonb,'2'::jsonb,'3'::jsonb)
        AND e.details_json->>'kind' IN ('L1','list','detail','history','search')
        AND e.details_json->>'level' IN ('L1','L2','L3','direct')
        AND jsonb_typeof(e.details_json->'bytes')='number' AND e.details_json->>'bytes' ~ '^(0|[1-9][0-9]{0,11})$'
        AND jsonb_typeof(e.details_json->'other_task_bytes')='number'
        AND e.details_json->>'other_task_bytes' ~ '^[0-9]{1,12}$'
        AND jsonb_typeof(e.details_json->'other_session_bytes')='number'
        AND e.details_json->>'other_session_bytes' ~ '^[0-9]{1,12}$'
        AND jsonb_typeof(e.details_json->'other_tasks')='array'
        AND jsonb_typeof(e.details_json->'other_sessions')='array'
    ), valid AS MATERIALIZED (
      -- Earlier events measured response fragments. Keep this traffic
      -- visible without inferring content or savings from metadata.
      SELECT *,d->'v'='1'::jsonb AS legacy,d->'v'='3'::jsonb AS detailed FROM raw
      WHERE d->'v'='1'::jsonb OR (
        jsonb_typeof(d->'content_bytes')='number' AND d->>'content_bytes' ~ '^[0-9]{1,12}$'
        AND jsonb_typeof(d->'external_content_bytes')='number' AND d->>'external_content_bytes' ~ '^[0-9]{1,12}$'
        AND jsonb_typeof(d->'read_tasks')='array' AND jsonb_typeof(d->'read_sessions')='array'
        AND (d->'v'='2'::jsonb OR (
          jsonb_typeof(d->'definition_bytes')='number' AND d->>'definition_bytes' ~ '^[0-9]{1,12}$'
          AND jsonb_typeof(d->'history_bytes')='number' AND d->>'history_bytes' ~ '^[0-9]{1,12}$'
          AND jsonb_typeof(d->'rule_bytes')='number' AND d->>'rule_bytes' ~ '^[0-9]{1,12}$'
        ))
        AND (NOT (d ? 'l1') OR (
          d->>'kind'='L1' AND d->>'level'='L1'
          AND d->'l1'->>'result' IN ('history','rules_only','unchanged')
          AND jsonb_typeof(d->'l1'->'full_bytes')='number' AND d->'l1'->>'full_bytes' ~ '^[1-9][0-9]{0,11}$'
          AND jsonb_typeof(d->'l1'->'history_saved_bytes')='number' AND d->'l1'->>'history_saved_bytes' ~ '^[0-9]{1,12}$'
          AND jsonb_typeof(d->'l1'->'rules_saved_bytes')='number' AND d->'l1'->>'rules_saved_bytes' ~ '^[0-9]{1,12}$'
        ))
      )
    ), parsed AS (
      SELECT event_id,session_id,created_at,tracked,received_at,method,
        definition_included,history_included,rules_included,feedback,feedback_at,
        d->>'kind' AS kind,d->>'level' AS level,
        CASE WHEN detailed THEN (d->>'definition_bytes')::bigint END AS definition_bytes,
        CASE WHEN detailed THEN (d->>'history_bytes')::bigint END AS history_bytes,
        CASE WHEN detailed THEN (d->>'rule_bytes')::bigint END AS rule_bytes,
        (d->>'bytes')::bigint AS bytes,(d->>'other_task_bytes')::bigint AS task_bytes,
        (d->>'other_session_bytes')::bigint AS session_bytes,
        legacy,
        CASE WHEN NOT legacy THEN d->'l1' END AS bootstrap,
        CASE WHEN NOT legacy THEN (d->>'content_bytes')::bigint ELSE 0 END AS content_bytes,
        CASE WHEN NOT legacy THEN (d->>'external_content_bytes')::bigint ELSE 0 END AS external_bytes,
        CASE WHEN NOT legacy THEN d->'read_tasks' ELSE '[]'::jsonb END AS read_tasks,
        CASE WHEN NOT legacy THEN d->'read_sessions' ELSE '[]'::jsonb END AS read_sessions,
        d->'other_tasks' AS other_tasks,d->'other_sessions' AS other_sessions
      FROM valid
    )
    SELECT * FROM parsed WHERE task_bytes <= bytes AND session_bytes <= bytes
        AND content_bytes <= bytes AND external_bytes <= content_bytes
        AND (definition_bytes IS NULL OR definition_bytes+history_bytes+rule_bytes<=bytes)
        AND (kind IN ('detail','history') OR content_bytes=0)
        AND (bootstrap IS NULL OR (bootstrap->>'full_bytes')::bigint
          = bytes+(bootstrap->>'history_saved_bytes')::bigint+(bootstrap->>'rules_saved_bytes')::bigint)
        -- Zero is measured only for an explicitly empty, reference-free
        -- unchanged L1 check. Legacy rows have no validated bootstrap.
        AND ((bytes>0 AND (bootstrap->'no_content' IS NULL OR bootstrap->'no_content'='false'::jsonb))
          OR (bytes=0 AND kind='L1' AND level='L1' AND bootstrap->>'result'='unchanged'
            AND bootstrap->'no_content'='true'::jsonb AND (bootstrap->>'history_saved_bytes')::bigint>0
            AND other_tasks='[]'::jsonb AND other_sessions='[]'::jsonb
            AND read_tasks='[]'::jsonb AND read_sessions='[]'::jsonb))
        AND NOT EXISTS (
          SELECT 1 FROM jsonb_array_elements(other_tasks || other_sessions || read_tasks || read_sessions) ref
          WHERE jsonb_typeof(ref.value)<>'string' OR ref.value='""'::jsonb
        )`;
}

/** Report only measurements for owned, individual home sessions. Filter by
 * the task at retrieval time so a later move cannot relabel past bandwidth. */
export async function readContextUsage(ownerId: string, cookieHash: string, scope: Scope)
  : Promise<ContextUsage | {disabled: true}> {
  return db.transaction(async tx => {
    const [owner] = await tx.execute<{permitted: boolean; enabled: boolean; receipts: boolean}>(sql`
      SELECT ${oidcMember()} AS permitted,
        to_regclass('context_retrievals') IS NOT NULL AS receipts,
        u.component_preferences->'contextstats' IS DISTINCT FROM 'false'::jsonb AS enabled
      FROM users u JOIN web_sessions w ON w.user_id=u.id
      WHERE u.id=${ownerId} AND w.id_hash=${cookieHash} AND w.expires_at>clock_timestamp()`);
    if (!owner) throw new LifecycleError('SESSION_EXPIRED', 401);
    if (!owner.permitted) throw new LifecycleError('FORBIDDEN', 403);
    if (!owner.enabled || !componentAvailable('contextstats')) return {disabled: true as const};

    const eligible = eligibleSession(ownerId);
    const {days, sessionId, taskId, warningPage, sessionPage, retrievalPage} = scope;
    if (sessionId || taskId) {
      // A session can move. Authorize both resources now and use the task
      // recorded on the event below to preserve the original warning scope.
      const [owned] = await tx.execute(sql`
        SELECT 1 WHERE ${sessionId ? sql`EXISTS (
          SELECT 1 FROM sessions s WHERE ${eligible} AND s.id=${sessionId})` : sql`true`}
        AND ${taskId ? sql`EXISTS (
          SELECT 1 FROM tasks WHERE owner_user_id=${ownerId} AND id=${taskId})` : sql`true`}`);
      if (!owned) throw new LifecycleError('NOT_FOUND', 404);
    }

    // Resolve titles only for the requested page of eligible home sessions.
    // Neither hashed references nor source session names leave the database.
    const warnings = warningPage ? sql`, 'warning_page', (
      SELECT jsonb_build_object('page',${warningPage}::int,
        'items',coalesce(jsonb_agg(w ORDER BY w.last_external_at DESC,w.session_id),'[]'::jsonb))
      FROM (
        SELECT sig.session_id,left(s.title,180) AS title,sig.last_external_at,
          sig.read_tasks,sig.read_sessions,sig.content_bytes,sig.external_bytes AS external_content_bytes,
          array_remove(ARRAY[
            CASE WHEN sig.breadth THEN 'breadth' END,
            CASE WHEN sig.volume THEN 'volume' END,
            CASE WHEN sig.share THEN 'share' END
          ],NULL) AS reasons
        FROM signals sig JOIN sessions s ON s.id=sig.session_id
        WHERE ${eligible} AND (sig.breadth OR sig.volume OR sig.share)
        ORDER BY sig.last_external_at DESC,sig.session_id
        LIMIT ${warningPageSize} OFFSET ${(warningPage-1)*warningPageSize}
      ) w
    )` : sql``;

    const evidence = sessionPage || retrievalPage;
    const sessions = sessionPage ? sql`, 'session_page', (
      SELECT jsonb_build_object('page',${sessionPage}::int,
        'items',coalesce(jsonb_agg(r ORDER BY r.bytes DESC,r.session_id),'[]'::jsonb))
      FROM (
        SELECT t.session_id,left(s.title,180) AS title,t.requests,t.bytes,t.saved_bytes,
          t.measured,t.tracked,t.received,t.rendered,t.useful,t.not_useful,t.definition_bytes,t.history_bytes,t.rule_bytes
        FROM totals t JOIN sessions s ON s.id=t.session_id
        WHERE ${eligible} ORDER BY t.bytes DESC,t.session_id
        LIMIT ${contextPageSize} OFFSET ${(sessionPage-1)*contextPageSize}
      ) r
    )` : sql``;
    // Only an explicitly selected, authorized session can return a history.
    // The event id breaks timestamp ties but never crosses the DB boundary.
    const history = retrievalPage && sessionId ? sql`, 'retrieval_page', (
      SELECT jsonb_build_object('page',${retrievalPage}::int,
        'items',coalesce(jsonb_agg(to_jsonb(r)-'event_id' ORDER BY r.requested_at DESC,r.event_id DESC),'[]'::jsonb))
      FROM (
        SELECT event_id,created_at AS requested_at,kind,level,bootstrap->>'result' AS result,bytes,
          (bootstrap->>'full_bytes')::bigint-bytes AS saved_bytes,definition_bytes,history_bytes,rule_bytes,
          tracked,received_at,method,definition_included,history_included,rules_included,feedback,feedback_at
        FROM measured ORDER BY created_at DESC,event_id DESC
        LIMIT ${contextPageSize} OFFSET ${(retrievalPage-1)*contextPageSize}
      ) r
    )` : sql``;
    const summaryFields = evidence ? sql`, 'retrieval', jsonb_build_object(
      'measured',coalesce(sum(measured),0),'tracked',coalesce(sum(tracked),0),
      'received',coalesce(sum(received),0),'rendered',coalesce(sum(rendered),0),
      'useful',coalesce(sum(useful),0),'not_useful',coalesce(sum(not_useful),0),
      'definition_bytes',sum(definition_bytes),'history_bytes',sum(history_bytes),'rule_bytes',sum(rule_bytes)
    )` : sql``;

    // Aggregate in the same snapshot as the optional page. Validate the
    // event format before casting to ignore legacy or partial measurements.
    const [result] = await tx.execute<{report: Aggregate}>(sql`
      WITH measured AS MATERIALIZED (
        ${contextMeasurements(ownerId,scope,{receipts:!!evidence && owner.receipts})}
      ), l1 AS (
        SELECT count(*) AS requests,sum(bytes) AS bytes,
          count(*) FILTER (WHERE bootstrap->>'result'='history') AS history,
          max(created_at) FILTER (WHERE bootstrap->>'result'='history') AS last_history_at,
          count(*) FILTER (WHERE bootstrap->>'result'='rules_only') AS rules_only,
          count(*) FILTER (WHERE bootstrap->>'result'='unchanged') AS unchanged,
          sum((bootstrap->>'full_bytes')::bigint) AS full_bytes,
          sum((bootstrap->>'history_saved_bytes')::bigint) AS history_saved_bytes,
          sum((bootstrap->>'rules_saved_bytes')::bigint) AS rules_saved_bytes
        FROM measured WHERE bootstrap IS NOT NULL HAVING count(*)>0
      ), targets AS (
        SELECT DISTINCT session_id,t.id
        FROM measured CROSS JOIN LATERAL jsonb_array_elements_text(other_tasks) t(id)
      ), reads AS (
        SELECT * FROM measured WHERE external_bytes>0
      ), task_widths AS (
        SELECT session_id,count(DISTINCT t.id) AS read_tasks
        FROM reads CROSS JOIN LATERAL jsonb_array_elements_text(read_tasks) t(id) GROUP BY session_id
      ), session_widths AS (
        SELECT session_id,count(DISTINCT s.id) AS read_sessions
        FROM reads CROSS JOIN LATERAL jsonb_array_elements_text(read_sessions) s(id) GROUP BY session_id
      ), totals AS (
        SELECT session_id,count(*) AS requests,sum(bytes) AS bytes,
          count(definition_bytes) AS measured,count(*) FILTER (WHERE tracked) AS tracked,
          count(received_at) AS received,
          -- A hook can acknowledge an unchanged selection without adding
          -- any of the measured text. Keep those receipts out of rendered.
          count(*) FILTER (WHERE method='hook' AND
            (definition_included OR history_included OR rules_included)) AS rendered,
          count(*) FILTER (WHERE feedback='useful') AS useful,
          count(*) FILTER (WHERE feedback='not_useful') AS not_useful,
          sum(definition_bytes) AS definition_bytes,sum(history_bytes) AS history_bytes,sum(rule_bytes) AS rule_bytes,
          sum((bootstrap->>'full_bytes')::bigint-bytes) AS saved_bytes,
          sum(task_bytes) AS task_bytes,sum(session_bytes) AS session_bytes,
          count(*) FILTER (WHERE legacy) AS legacy_requests,
          count(*) FILTER (WHERE content_bytes>0) AS content_reads,
          max(created_at) FILTER (WHERE external_bytes>0) AS last_external_at,
          sum(content_bytes) AS content_bytes, sum(external_bytes) AS external_bytes
        FROM measured GROUP BY session_id
      ), signals AS (
        SELECT totals.*,coalesce(read_tasks,0) AS read_tasks,coalesce(read_sessions,0) AS read_sessions,
          coalesce(read_tasks,0)>=${thresholds.otherTasks} OR coalesce(read_sessions,0)>=${thresholds.otherSessions} AS breadth,
          external_bytes>=${thresholds.otherTaskBytes} AS volume,
          content_bytes>=${thresholds.shareMinimumBytes} AND external_bytes*100>=content_bytes*${thresholds.sharePercent} AS share
        FROM totals LEFT JOIN task_widths USING (session_id) LEFT JOIN session_widths USING (session_id)
      ), kinds AS (
        SELECT kind,count(*) AS requests,sum(bytes) AS bytes FROM measured GROUP BY kind
      ), levels AS (
        SELECT level,count(*) AS requests,sum(bytes) AS bytes FROM measured GROUP BY level
      )
      SELECT jsonb_build_object(
        'requests',coalesce(sum(requests),0),'bytes',coalesce(sum(bytes),0),
        'legacy_requests',coalesce(sum(legacy_requests),0),'l1',(SELECT to_jsonb(l1) FROM l1),
        'content_sessions',count(*) FILTER (WHERE content_reads>0),
        'content_reads',coalesce(sum(content_reads),0),'content_bytes',coalesce(sum(content_bytes),0),
        'external_content_bytes',coalesce(sum(external_bytes),0),
        'other_task_bytes',coalesce(sum(task_bytes),0),'other_session_bytes',coalesce(sum(session_bytes),0),
        'other_tasks',(SELECT count(DISTINCT id) FROM targets),
        'other_sessions',(SELECT count(DISTINCT i.id) FROM measured
          CROSS JOIN LATERAL jsonb_array_elements_text(other_sessions) i(id)),
        'home_sessions',count(*),'warning_sessions',count(*) FILTER (WHERE breadth OR volume OR share),
        'breadth',bool_or(breadth),'volume',bool_or(volume),'share',bool_or(share),
        'by_kind',coalesce((SELECT jsonb_agg(k ORDER BY kind) FROM kinds k),'[]'::jsonb),
        'by_level',coalesce((SELECT jsonb_agg(l ORDER BY level) FROM levels l),'[]'::jsonb)
        ${warnings}${summaryFields}${sessions}${history}
      ) AS report FROM signals`);
    const {breadth, volume, share, ...summary} = result.report;
    const reasons: ContextWarning[] = [];
    if (breadth) reasons.push('breadth');
    if (volume) reasons.push('volume');
    if (share) reasons.push('share');
    const status: ContextUsage['status'] = !summary.requests ? 'unmeasured' : reasons.length ? 'warning' : 'measured';
    return {...summary, days, reasons, status};
  }, {isolationLevel: 'repeatable read', accessMode: 'read only'});
}
