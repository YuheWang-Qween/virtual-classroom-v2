import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/supabase-auth';
import { fetchPracticeRows, aggregatePractice } from '@/lib/practice-query';

export const runtime = 'nodejs';

/** 学生端：查询自己的练习记录与学情统计。 */
export async function GET(request: NextRequest) {
  const session = await getSessionUser(request.cookies);
  if (!session) {
    return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });
  }
  if (session.user.appRole !== 'student') {
    return NextResponse.json({ error: '仅学生账号可查询个人练习数据' }, { status: 403 });
  }

  try {
    const rows = await fetchPracticeRows(session.user.id);
    return NextResponse.json({ sessions: rows, aggregate: aggregatePractice(rows) });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[PracticeMy] 错误:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
