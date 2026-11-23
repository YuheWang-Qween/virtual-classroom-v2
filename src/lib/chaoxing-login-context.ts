import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { getRealOrigin } from '@/lib/auth-utils';
import { normalizeAppRole, type AppRole } from '@/lib/app-role';

const LOGIN_CONTEXT_COOKIE = 'chaoxing_login_ctx';
const LOGIN_CONTEXT_MAX_AGE = 60 * 10;
const TEACHER_GRANT_MAX_AGE = 60 * 10;

/**
 * 登录发起时的上下文，跨超星跳转把落地路径带回来。签名是为了让 nextPath
 * 只可能来自本应用发起的登录，避免被构造成任意跳转目标。
 */
interface LoginContext {
  version: 2;
  nextPath: string;
  appRole: AppRole;
  expectedFid: string;
  expiresAt: number;
}

/**
 * 教师口令验证通过后的一次性通行令牌。教师入口的登录上下文 Cookie 只能由
 * 注册域名上的 GET /api/auth/chaoxing 在浏览器导航中种下，令牌负责把
 * 「教师」这个角色安全地捎带过去，避免仅凭 GET 参数就能直接取得教师身份。
 */
interface TeacherGrant {
  version: 1;
  kind: 'teacher-login-grant';
  nextPath: string;
  expiresAt: number;
}

function getSigningSecret(): string {
  const secret = process.env.CHAOXING_SECRET?.trim();
  if (!secret) throw new Error('缺少 CHAOXING_SECRET');
  return secret;
}

function equal(left: string, right: string): boolean {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(left), hash(right));
}

function signPayload(payload: object): string {
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', getSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function parseSignedPayload(value: string | null | undefined): Record<string, unknown> | null {
  if (!value) return null;
  const [payload, signature, extra] = value.split('.');
  if (!payload || !signature || extra) return null;
  const expected = createHmac('sha256', getSigningSecret()).update(payload).digest('base64url');
  if (!equal(signature, expected)) return null;

  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function encode(context: LoginContext): string {
  return signPayload(context);
}

function decode(value: string | undefined): LoginContext | null {
  const parsed = parseSignedPayload(value);
  if (!parsed) return null;
  if (
    parsed.version !== 2 ||
    typeof parsed.nextPath !== 'string' ||
    (parsed.appRole !== 'student' && parsed.appRole !== 'teacher') ||
    typeof parsed.expectedFid !== 'string' ||
    !parsed.expectedFid ||
    typeof parsed.expiresAt !== 'number' ||
    parsed.expiresAt <= Date.now()
  ) {
    return null;
  }
  return parsed as unknown as LoginContext;
}

export function setLoginContextCookie(
  response: NextResponse,
  request: NextRequest,
  nextPath: string,
  appRole: AppRole,
  expectedFid: string,
): void {
  response.cookies.set(
    LOGIN_CONTEXT_COOKIE,
    encode({
      version: 2,
      nextPath,
      appRole: normalizeAppRole(appRole),
      expectedFid,
      expiresAt: Date.now() + LOGIN_CONTEXT_MAX_AGE * 1000,
    }),
    {
      httpOnly: true,
      secure: getRealOrigin(request).startsWith('https:'),
      sameSite: 'lax',
      path: '/',
      maxAge: LOGIN_CONTEXT_MAX_AGE,
    },
  );
}

export function readLoginContext(request: NextRequest): LoginContext | null {
  return decode(request.cookies.get(LOGIN_CONTEXT_COOKIE)?.value);
}

export function clearLoginContextCookie(response: NextResponse, request: NextRequest): void {
  response.cookies.set(LOGIN_CONTEXT_COOKIE, '', {
    httpOnly: true,
    secure: getRealOrigin(request).startsWith('https:'),
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

/** 给通过口令校验的教师签发一次性登录令牌，由登录发起端的 GET 校验。 */
export function createTeacherGrant(nextPath: string): string {
  return signPayload({
    version: 1,
    kind: 'teacher-login-grant',
    nextPath,
    expiresAt: Date.now() + TEACHER_GRANT_MAX_AGE * 1000,
  });
}

/**
 * 已消费的教师令牌（一次性语义）：单实例内存表，键为完整令牌串，值为过期时间。
 * 每次校验时顺带清理已过期条目，避免无限增长。
 */
const consumedTeacherGrants = new Map<string, number>();

/** 校验教师令牌；有效且未被使用过则返回其中携带的安全落地路径（令牌随即作废）。 */
export function readTeacherGrant(value: string | null): { nextPath: string } | null {
  const now = Date.now();
  for (const [token, expiresAt] of consumedTeacherGrants) {
    if (expiresAt <= now) consumedTeacherGrants.delete(token);
  }
  if (!value) return null;
  const parsed = parseSignedPayload(value);
  if (!parsed) return null;
  if (
    parsed.version !== 1 ||
    parsed.kind !== 'teacher-login-grant' ||
    typeof parsed.nextPath !== 'string' ||
    typeof parsed.expiresAt !== 'number' ||
    parsed.expiresAt <= now
  ) {
    return null;
  }
  if (consumedTeacherGrants.has(value)) return null;
  consumedTeacherGrants.set(value, parsed.expiresAt);
  return { nextPath: parsed.nextPath };
}
