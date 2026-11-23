import { createHash, timingSafeEqual } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { normalizeSafeRedirectPath } from '@/lib/auth-utils';
import { createChaoxingAuthorizationUrl, getChaoxingLoginBase } from '@/lib/chaoxing-client';
import { createTeacherGrant } from '@/lib/chaoxing-login-context';

interface TeacherLoginBody {
  code?: unknown;
  fid?: unknown;
  next?: unknown;
}

const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const attemptsByClient = new Map<string, { count: number; resetAt: number }>();

function clientKey(request: NextRequest): string {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';
  return createHash('sha256').update(ip).digest('hex').slice(0, 16);
}

function isRateLimited(key: string): boolean {
  const state = attemptsByClient.get(key);
  if (!state) return false;
  if (Date.now() >= state.resetAt) {
    attemptsByClient.delete(key);
    return false;
  }
  return state.count >= MAX_ATTEMPTS;
}

function recordFailure(key: string): void {
  const now = Date.now();
  const state = attemptsByClient.get(key);
  if (!state || now >= state.resetAt) {
    attemptsByClient.set(key, { count: 1, resetAt: now + ATTEMPT_WINDOW_MS });
    return;
  }
  state.count += 1;
}

function secureEqual(left: string, right: string): boolean {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(left), hash(right));
}

function jsonError(message: string, status: number): NextResponse {
  const response = NextResponse.json({ error: message }, { status });
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

/**
 * 教师口令入口（第一跳）：校验口令，返回「注册域名上的登录发起地址」。
 *
 * - 不写登录 Cookie、不做 Origin 校验：平台网关会改写 Host/转发头，从预览域名
 *   等非默认入口访问时 Origin 永远对不上，只会误杀真实用户；教师身份防伪由
 *   「口令 + HMAC 签名的一次性 grant」承担，口令错误率限制保留。
 * - 登录上下文 Cookie 统一由注册域名上的 GET /api/auth/chaoxing 在浏览器顶级
 *   导航中种下（第三方站点无法替用户伪造这一跳），保证与超星回调同域。
 */
export async function POST(request: NextRequest) {
  const key = clientKey(request);
  if (isRateLimited(key)) {
    const response = NextResponse.json(
      { error: '尝试次数过多，请 10 分钟后再试' },
      { status: 429 },
    );
    response.headers.set('Retry-After', '600');
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }

  let body: TeacherLoginBody;
  try {
    body = (await request.json()) as TeacherLoginBody;
  } catch {
    return jsonError('请求体必须是 JSON', 400);
  }

  const submittedCode = typeof body.code === 'string' ? body.code.trim() : '';
  const expectedCode = process.env.TEACHER_LOGIN_CODE?.trim() || '123';
  if (!submittedCode || !secureEqual(submittedCode, expectedCode)) {
    recordFailure(key);
    return jsonError('教师口令不正确', 401);
  }
  attemptsByClient.delete(key);

  try {
    // 先生成一次授权地址：顺带完成机构白名单校验，并把实际使用的 FID 带给发起端。
    const fid = typeof body.fid === 'string' ? body.fid : null;
    const authorizationUrl = createChaoxingAuthorizationUrl(fid);
    const stateFid = authorizationUrl.searchParams.get('state') ?? '';

    const nextPath =
      normalizeSafeRedirectPath(typeof body.next === 'string' ? body.next : null) || '/';
    const grant = createTeacherGrant(nextPath);

    const loginBase = getChaoxingLoginBase();
    const handoff = new URL('/api/auth/chaoxing', loginBase || request.nextUrl.origin);
    handoff.searchParams.set('role', 'teacher');
    handoff.searchParams.set('grant', grant);
    if (stateFid) {
      handoff.searchParams.set('fid', stateFid);
    }

    const response = NextResponse.json({ authorizationUrl: handoff.toString() });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    console.error('教师口令登录失败:', error);
    return jsonError('登录服务暂时不可用，请稍后重试', 500);
  }
}
