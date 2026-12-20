import { sql } from 'drizzle-orm';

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
    AND (tail.external_message_id=f.message_key OR (tail.external_message_id IS NULL AND EXISTS (
      SELECT FROM message_sync_keys k WHERE k.session_id=s.id AND k.message_id=tail.id AND k.external_id=f.message_key)))
    AND (anchor.external_message_id=r.message_key OR (anchor.external_message_id IS NULL AND EXISTS (
      SELECT FROM message_sync_keys k WHERE k.session_id=s.id AND k.message_id=anchor.id AND k.external_id=r.message_key)))
    AND NOT EXISTS (SELECT FROM session_stats later WHERE later.session_id=s.id AND later.kind='round'
      AND later.event_key<>r.event_key AND later.sequence>=r.sequence)`;
