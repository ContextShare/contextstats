import { sql, type SQL } from 'drizzle-orm';
import { matchesMessageKey } from './evidence';

export function statsResults(
  owner: string, visible: SQL, match: (field: SQL) => SQL,
): SQL {
  return sql`
    SELECT sessions.id,sessions.title,sessions.updated_at AS activity FROM sessions
    WHERE sessions.owner_user_id=${owner} AND NOT sessions.archived AND sessions.class<>'group' AND (${visible})
      AND EXISTS (SELECT FROM session_stats e JOIN messages m ON m.id=e.message_id AND m.session_id=e.session_id
        WHERE e.session_id=sessions.id AND ${matchesMessageKey(sql`e.message_key`)}
        AND ${match(sql`concat_ws(' ',sessions.title,e.kind,e.tool,e.action,e.state)`)})`;
}
