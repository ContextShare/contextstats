import { sql, type SQL } from 'drizzle-orm';
import type { StatsOverview, StatsPage, StatsSort } from '../stats-overview';
import { efficiencyReport } from './efficiency';

const columns: Record<StatsSort, SQL> = {
  recent: sql`last_active`, timed: sql`timed_ms`, waiting: sql`wait_ms`,
  input: sql`input`, context: sql`context_bytes`, tokens: sql`total`, failures: sql`failures`, retries: sql`retries`, tools: sql`tools`,
  title: sql`lower(title)`,
};

const usage = sql`jsonb_build_object('input', input, 'output', output, 'cached', cached,
  'reasoning', reasoning, 'total', total)`;

function partial(aggregate: boolean) {
  const counter = (column: SQL) => aggregate ? sql`coalesce(sum(${column}),0)` : sql`coalesce(${column},0)`;
  return sql`jsonb_build_object(
    'missing_total', ${counter(sql`missing_total`)},
    'total_without_pair', ${counter(sql`total_without_pair`)},
    'input_without_output', ${counter(sql`input_without_output`)},
    'output_without_input', ${counter(sql`output_without_input`)},
    'cached_without_input', ${counter(sql`cached_without_input`)},
    'reasoning_without_output', ${counter(sql`reasoning_without_output`)})`;
}

// Only the requested page crosses the database boundary. The action totals,
// counters, and sparse calendar series always use the full active cohort.
export function projectReport(days: StatsOverview['days'], paging: StatsPage) {
  const { page, limit, sort, order } = paging;
  // A recorder can report remote reads or totals without model input.
  // Order that tail on the server so it never gets buried on later pages.
  const fallback = sort === 'input' && !paging.measured ? sql`
    CASE WHEN input IS NULL THEN context_bytes END DESC NULLS LAST,
    CASE WHEN input IS NULL THEN total END DESC NULLS LAST,
    CASE WHEN input IS NULL THEN last_active END DESC NULLS LAST,` : sql``;
  const sortBy = sql`${columns[sort]} ${order === 'asc' ? sql`ASC` : sql`DESC`} NULLS LAST, ${fallback} id`;
  return sql`
    , per_session AS (
      SELECT c.id, c.title, c.project_name, c.last_active, r.context_bytes,
        t.elapsed_ms, t.duration_ms AS timed_ms, t.wait_ms,
        t.elapsed_ms-coalesce(t.duration_ms,0) AS unmeasured_ms,
        t.tools, t.failures, t.retries, t.input, t.output, t.cached, t.reasoning, t.total,
        t.missing_total, t.total_without_pair, t.input_without_output, t.output_without_input,
        t.cached_without_input, t.reasoning_without_output
      FROM cohort c LEFT JOIN totals t ON c.id=t.session_id AND t.lane IS NULL
      LEFT JOIN remote r ON r.session_id=c.id
    )
    ${efficiencyReport(days)}
    , compared AS (
      SELECT * FROM per_session
      ${paging.measured ? sql`WHERE ${columns[sort]} IS NOT NULL` : sql``}
    ), bounds AS (
      SELECT count(*)::int AS n,
        least(${page}::int, greatest(1, ceil(count(*)::numeric / ${limit})::int)) AS page,
        (now() AT TIME ZONE 'UTC')::date AS today FROM compared
    ), ranked AS (
      SELECT *, row_number() OVER (ORDER BY ${sortBy}) AS rank FROM compared
    ), page_rows AS (
      SELECT rank, jsonb_build_object(
        'id', id, 'title', title, 'project_name', project_name,
        'last_active', to_char(last_active AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'elapsed_ms', elapsed_ms, 'timed_ms', timed_ms, 'wait_ms', wait_ms,
        'unmeasured_ms', unmeasured_ms, 'tools', tools, 'failures', failures, 'retries', retries,
        'context_bytes', context_bytes, 'usage', ${usage}, 'partial', ${partial(false)}
      ) AS item FROM ranked CROSS JOIN bounds
      WHERE rank > (page-1)::bigint * ${limit} AND rank <= page::bigint * ${limit}
    ), actions AS (
      SELECT lane, sum(count) AS count, sum(timed) AS timed, sum(duration_ms) AS duration_ms
      FROM totals WHERE lane IS NOT NULL GROUP BY lane
    ), summary AS (
      SELECT jsonb_build_object(
        'timed_ms', sum(timed_ms), 'wait_ms', sum(wait_ms),
        'partial', ${partial(true)},
        'usage', jsonb_build_object('input', sum(input), 'output', sum(output),
          'cached', sum(cached), 'reasoning', sum(reasoning), 'total', sum(total)),
        'coverage', jsonb_build_object('timed', count(timed_ms), 'waiting', count(wait_ms),
          'input', count(input), 'output', count(output), 'cached', count(cached),
          'reasoning', count(reasoning), 'total', count(total)),
        'paired', jsonb_build_object('count', count(*) FILTER (WHERE timed_ms IS NOT NULL AND wait_ms IS NOT NULL),
          'timed_ms', sum(timed_ms) FILTER (WHERE wait_ms IS NOT NULL),
          'wait_ms', sum(wait_ms) FILTER (WHERE timed_ms IS NOT NULL))
      ) AS result FROM per_session
    ), daily AS (
      -- Use the recorded event end, or its start if there is no end. A
      -- session's creation or latest sync time is never a token timestamp.
      SELECT c.project_id, c.project_name, (o.recorded AT TIME ZONE 'UTC')::date AS day,
        sum(input_tokens) AS input, sum(output_tokens) AS output, sum(cached_tokens) AS cached,
        sum(reasoning_tokens) AS reasoning, sum(total_tokens) AS total
      FROM observations o JOIN cohort c ON c.id=o.session_id CROSS JOIN bounds
      WHERE o.recorded BETWEEN ((today - (${days}::int-1))::timestamp AT TIME ZONE 'UTC') AND now()
        AND coalesce(input_tokens,output_tokens,cached_tokens,reasoning_tokens,total_tokens) IS NOT NULL
      GROUP BY 1,2,3
    ), projects_by_day AS (
      SELECT project_id AS id, coalesce(project_name,'Unassigned') AS name,
        jsonb_agg(jsonb_build_object('day', day, 'usage', ${usage}) ORDER BY day) AS days
      FROM daily GROUP BY project_id,project_name
    )
    SELECT jsonb_build_object(
      'page', page, 'total', (SELECT count(*) FROM per_session),
      ${paging.measured ? sql`'measured', true, 'compared', n,` : sql``}
      'has_more', page::bigint * ${limit} < n,
      'sessions', coalesce((SELECT jsonb_agg(item ORDER BY rank) FROM page_rows),'[]'),
      'actions', coalesce((SELECT jsonb_agg(a ORDER BY duration_ms DESC NULLS LAST, count DESC, lane)
        FROM actions a),'[]'),
      'summary', (SELECT result FROM summary),
      'efficiency', (SELECT result FROM efficiency),
      'trend', jsonb_build_object('start_day', today - (${days}::int-1), 'end_day', today,
        'projects', coalesce((SELECT jsonb_agg(p ORDER BY name,id) FROM projects_by_day p),'[]'))
    ) AS report FROM bounds`;
}
