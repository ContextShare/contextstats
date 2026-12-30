import { sql } from 'drizzle-orm';
import { componentAvailable, componentEnabled } from '@/lib/component-settings';
import { db } from '../db';
import { oidcMember } from '../oidc-access';
import { LifecycleError, type LifecycleTx } from '../session-writer-lock';

/** Telemetry is optional. A settings outage must never interrupt recording. */
export async function statsEnabled(userId: string, tx?: LifecycleTx) {
  try {
    return await componentEnabled('contextstats', userId, tx);
  } catch {
    return false;
  }
}

type StatsOwner = {admin: boolean; receipts: boolean};

// Check the owner, membership and Stats preference in the same snapshot as the report.
export function readOwnerStats<T>(ownerId: string, cookieHash: string,
  read: (tx: LifecycleTx, owner: StatsOwner) => Promise<T>, options?: {receipts: boolean}) {
  return db.transaction(async tx => {
    const [owner] = await tx.execute<StatsOwner & {permitted: boolean; enabled: boolean}>(sql`
      SELECT ${oidcMember()} AS permitted, u.is_admin AS admin,
        ${options?.receipts ? sql`to_regclass('context_retrievals') IS NOT NULL` : sql`false`} AS receipts,
        u.component_preferences->'contextstats' IS DISTINCT FROM 'false'::jsonb AS enabled
      FROM users u JOIN web_sessions w ON w.user_id=u.id
      WHERE u.id=${ownerId} AND w.id_hash=${cookieHash} AND w.expires_at>clock_timestamp()`);
    if (!owner) throw new LifecycleError('SESSION_EXPIRED', 401);
    if (!owner.permitted) throw new LifecycleError('FORBIDDEN', 403);
    if (!owner.enabled || !componentAvailable('contextstats')) return {disabled: true as const};
    return read(tx, owner);
  }, {isolationLevel: 'repeatable read', accessMode: 'read only'});
}
