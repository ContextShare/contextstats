import { sql, type SQL } from 'drizzle-orm';

export function statsResults(
  owner: string, visible: SQL, match: (field: SQL) => SQL,
): SQL {
  return sql`
    SELECT sessions.id,sessions.title,sessions.updated_at AS activity FROM sessions
    WHERE sessions.owner_user_id=${owner} AND NOT sessions.archived AND sessions.class<>'group' AND (${visible})
      AND EXISTS (SELECT FROM session_stats e JOIN messages m ON m.id=e.message_id AND m.session_id=e.session_id
        WHERE e.session_id=sessions.id AND (m.external_message_id=e.message_key
          OR (m.external_message_id IS NULL AND EXISTS (SELECT FROM message_sync_keys k
            WHERE k.message_id=m.id AND k.session_id=m.session_id AND k.external_id=e.message_key)))
        AND ${match(sql`concat_ws(' ',sessions.title,e.kind,e.tool,e.action,e.state)`)})`;
}
