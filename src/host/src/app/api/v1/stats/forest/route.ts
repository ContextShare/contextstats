import type { NextRequest } from 'next/server';
import { ownerStatsRequest } from '@/lib/session-stats/http';
import { readStatsForest } from '@/lib/session-stats/forest';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  return ownerStatsRequest(request, query => query.size ? undefined : true, 'INVALID_FOREST_QUERY', readStatsForest);
}
