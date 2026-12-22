import { NextRequest, NextResponse } from 'next/server';
import { LOCAL_DEV_LOGOUT_COOKIE, isLocalDevAuthEnabled } from '@/lib/supabase-auth';

export async function GET(request: NextRequest) {
  if (!isLocalDevAuthEnabled()) {
    return NextResponse.json({ error: '本地开发免登录未启用' }, { status: 403 });
  }
  const role = request.nextUrl.searchParams.get('role') === 'teacher' ? 'teacher' : 'student';
  const target = role === 'teacher' ? '/teacher' : '/';
  const response = NextResponse.redirect(new URL(target, request.url));
  response.cookies.set(LOCAL_DEV_LOGOUT_COOKIE, '', { path: '/', maxAge: 0 });
  response.cookies.set('local-dev-role', role, { path: '/', httpOnly: true, sameSite: 'lax' });
  return response;
}
