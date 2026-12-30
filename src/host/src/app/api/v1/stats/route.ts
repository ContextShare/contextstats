import type { NextRequest } from 'next/server';
import { ownerStatsRequest } from '@/lib/session-stats/http';
import { readStatsOverview } from '@/lib/session-stats/overview';
import { statsSorts, type StatsSort, type StatsPage } from '@/lib/stats-overview';

export const dynamic = 'force-dynamic';

const keys = new Set(['days','page','limit','sort','order','measured']);

function parse(query: URLSearchParams) {
  for (const name of query.keys()) if (!keys.has(name) || query.getAll(name).length !== 1) return;
  const days = query.get('days') ?? '30';
  const page = query.get('page') ?? '1';
  const limit = query.get('limit') ?? '10';
  const sort = query.get('sort') ?? 'recent';
  const order = query.get('order') ?? 'desc';
  const measured = query.has('measured');
  if (measured && (query.get('measured')!=='1' || !['context','input'].includes(sort))) return;
  if (!['7','30','90'].includes(days) || !/^[1-9]\d{0,8}$/.test(page) ||
      !['10','25','50'].includes(limit) || !statsSorts.some(value => value === sort) ||
      (order !== 'asc' && order !== 'desc')) return;
  const paging: StatsPage = { page: Number(page), limit: Number(limit) as StatsPage['limit'], sort: sort as StatsSort, order, ...(measured && {measured}) };
  return { days: Number(days) as 7 | 30 | 90, paging };
}

export async function GET(request: NextRequest) {
  return ownerStatsRequest(request, parse, 'INVALID_RANGE',
    (actor, hash, range) => readStatsOverview(actor, hash, range.days, range.paging));
}
