import { oidcMember } from '@/lib/oidc-access';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { LifecycleTx } from '../session-writer-lock';
import { messageSyncKeys, sessionStats } from '../schema';
import { statsEvent, STATS_BODY_BYTES, STATS_SESSION_LIMIT } from './contract';
import { statsEnabled } from './enabled';
import { statsRow } from './rows';

const hash = (...parts:string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const wireFields = new Set(['kind','state','index','start_ms','end_ms','duration_ms','tool','action','detail','usage']);

// Called only during a NEW server-authorized message insert. Clients supply
// offsets, never session IDs, message IDs, event keys, sequences or round keys.
export async function recordChannelStats(tx:LifecycleTx, session:string, principal:string,
  external:string, inserted:readonly string[], measurements:unknown) {
  if (!Array.isArray(measurements) || !measurements.length || measurements.length > 200 ||
      Buffer.byteLength(JSON.stringify(measurements)) > STATS_BODY_BYTES) return;
  const [owner] = await tx.execute<{id:string}>(sql`
    SELECT i.user_id AS id FROM identities i JOIN sessions s ON s.principal=i.principal AND s.owner_user_id=i.user_id
      JOIN users u ON u.id=i.user_id
    WHERE s.id=${session} AND i.principal=${principal} AND s.class='trusted'
      AND NOT s.public AND NOT s.archived AND s.mode<>'locked'
      AND ${oidcMember()}
    FOR SHARE OF i,u`);
  if (!owner || !await statsEnabled(owner.id,tx)) return;
  const [count] = await tx.execute<{n:number}>(sql`SELECT count(*)::int AS n FROM session_stats WHERE session_id=${session}`);
  if (count.n+measurements.length > STATS_SESSION_LIMIT) return;
  const base = hash('channel', session, external);
  const round = hash(base,'round');
  const anchors = new Map<string,string>();
  const rows = [];
  for (const [sequence,item] of measurements.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).some(key => !wireFields.has(key))) return;
    const {index,...payload}=item;
    if (!Number.isSafeInteger(index) || !inserted[index] || !['round','model','tool'].includes(payload.kind) ||
        (payload.kind==='round' && (sequence!==0 || index!==0))) return;
    const messageKey=base+':'+index;
    const event=statsEvent.safeParse({...payload, message_key:messageKey, sequence,
      round_key:round, key:payload.kind==='round' ? round : hash(base,String(sequence))});
    if (!event.success) return;
    anchors.set(inserted[index],messageKey);
    rows.push(statsRow(session,inserted[index],event.data));
  }
  await tx.insert(messageSyncKeys).values([...anchors].map(([messageId,externalId])=>({sessionId:session,messageId,externalId})));
  await tx.insert(sessionStats).values(rows);
}
