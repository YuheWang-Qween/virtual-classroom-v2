import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/supabase-auth';
import { fetchPracticeRecordById } from '@/lib/practice-query';

export const runtime = 'nodejs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 单条练习详情：本人或教师可读。 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const session = await getSessionUser(request.cookies);
  if (!session) {
    return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: '无效的记录 ID' }, { status: 400 });
  }

  try {
    const record = await fetchPracticeRecordById(id);
    if (!record) {
      return NextResponse.json({ error: '记录不存在' }, { status: 404 });
    }

    const isOwner = record.user_id === session.user.id;
    const isTeacher = session.user.appRole === 'teacher';
    if (!isOwner && !isTeacher) {
      return NextResponse.json({ error: '无权查看该记录' }, { status: 403 });
    }

    return NextResponse.json({ record });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[PracticeDetail] 错误:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
