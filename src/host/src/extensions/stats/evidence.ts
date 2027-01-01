import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

// An imported alias is evidence only when the message has no direct key.
// The health query projects the latest message without its session column.
export function matchesMessageKey(key: SQLWrapper, message: SQL = sql`m`, sessionId: SQL = sql`m.session_id`) {
  return sql<boolean | null>`(${message}.external_message_id=${key} OR (${message}.external_message_id IS NULL AND EXISTS (
    SELECT 1 FROM message_sync_keys k WHERE k.session_id=${sessionId} AND k.message_id=${message}.id AND k.external_id=${key})))`;
}

// A replayable notification has no message key. Require an actual message
// event for the latest recorded message and a matching, still-anchored round.
// A newer round or a tool after the message cannot certify a final answer.
export const measured = sql`
  SELECT r.state, NOT EXISTS (
    SELECT FROM session_stats later WHERE later.session_id=s.id AND later.kind='tool'
      AND later.round_key=r.event_key AND later.sequence>f.sequence) AS final
  FROM session_stats f JOIN session_stats r ON r.session_id=f.session_id
    AND r.event_key=f.round_key AND r.kind='round' AND r.round_key=r.event_key
    AND r.sequence<=f.sequence AND r.state IN ('complete','cancelled')
  JOIN messages anchor ON anchor.id=r.message_id AND anchor.session_id=s.id
  WHERE f.session_id=s.id AND f.message_id=tail.id AND f.kind='message' AND f.state='complete'
    AND ${matchesMessageKey(sql`f.message_key`, sql`tail`, sql`s.id`)}
    AND ${matchesMessageKey(sql`r.message_key`, sql`anchor`, sql`s.id`)}
    AND NOT EXISTS (SELECT FROM session_stats later WHERE later.session_id=s.id AND later.kind='round'
      AND later.event_key<>r.event_key AND later.sequence>=r.sequence)`;
