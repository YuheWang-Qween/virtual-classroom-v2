import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/supabase-auth';

/** 课堂服务端接口统一鉴权，避免绕过页面直接消耗 AI 服务。 */
export async function requireSession(request: NextRequest): Promise<NextResponse | null> {
  const session = await getSessionUser(request.cookies);
  return session
    ? null
    : NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });
}
