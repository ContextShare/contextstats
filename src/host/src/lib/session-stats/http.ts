import { type NextRequest, NextResponse } from 'next/server';
import { LifecycleError } from '../session-writer-lock';
import { authenticateUi, type UiActor } from '../ui-auth';
import { SESSION_COOKIE, sha256Hex } from '../web-session';

export function statsReply(body: unknown, status = 200) {
  return NextResponse.json(body, {status, headers: {'Cache-Control': 'private, no-store'}});
}

export function statsError(code: string, status: number) {
  return statsReply({code, error: `Unable to access session statistics: ${code}`}, status);
}

export function statsFailure(error: unknown) {
  // Request data, raw driver errors and credential details stay out of replies.
  if (error instanceof LifecycleError) return statsError(error.code, error.status);
  return statsError('INTERNAL_ERROR', 500);
}

type Personal = Extract<UiActor, {kind: 'user'}>;

export async function ownerStatsRequest<Query>(request: NextRequest,
  parse: (params: URLSearchParams) => Query | undefined, invalidCode: string,
  read: (actor: Personal, cookieHash: string, query: Query) => Promise<unknown>) {
  try {
    const auth = await authenticateUi(request);
    if ('error' in auth) return statsError(auth.code, auth.status);
    if (auth.actor.kind !== 'user') return statsError('OWNER_SIGN_IN_REQUIRED', 403);
    const cookie = request.cookies.get(SESSION_COOKIE)?.value;
    if (!cookie) return statsError('SESSION_EXPIRED', 401);
    const query = parse(request.nextUrl.searchParams);
    if (query === undefined) return statsError(invalidCode, 400);
    return statsReply(await read(auth.actor, sha256Hex(cookie), query));
  } catch (error) {
    return statsFailure(error);
  }
}
