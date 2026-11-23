import { NextRequest, NextResponse } from 'next/server';
import { normalizeSafeRedirectPath } from '@/lib/auth-utils';
import { createChaoxingAuthorizationUrl } from '@/lib/chaoxing-client';
import { readTeacherGrant, setLoginContextCookie } from '@/lib/chaoxing-login-context';
import { chaoxingErrorReason, loginErrorRedirect } from '@/lib/login-error';

/**
 * 登录发起入口。必须由浏览器直接导航（302 跳转到超星），这样登录上下文 Cookie
 * 才会种在当前域名上，与超星回调域名保持一致。
 *
 * 学生：GET /api/auth/chaoxing?next=/...
 * 教师：GET /api/auth/chaoxing?grant=...（口令已在 POST /api/auth/teacher 校验，
 *       令牌把「教师」角色和落地路径安全地捎带到注册域名上的这最后一跳）。
 */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    const grantToken = params.get('grant');

    let nextPath: string;
    let appRole: 'student' | 'teacher';

    if (grantToken) {
      const grant = readTeacherGrant(grantToken);
      if (!grant) {
        console.error('教师登录接力令牌无效或已过期');
        return loginErrorRedirect(request, 'oauth_failed');
      }
      nextPath = grant.nextPath;
      appRole = 'teacher';
    } else {
      // GET 直达视为学生入口。教师必须先经过服务端口令校验接口。
      nextPath = normalizeSafeRedirectPath(params.get('next')) || '/';
      appRole = 'student';
    }

    const authorizationUrl = createChaoxingAuthorizationUrl(params.get('fid'));
    const response = NextResponse.redirect(authorizationUrl);
    setLoginContextCookie(
      response,
      request,
      nextPath,
      appRole,
      authorizationUrl.searchParams.get('state') ?? '',
    );
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  } catch (error) {
    console.error('发起 Supabase 超星登录失败:', error);
    return loginErrorRedirect(request, chaoxingErrorReason(error));
  }
}
