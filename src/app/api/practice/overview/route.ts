import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/supabase-auth';
import { fetchPracticeRows, groupByStudent, aggregatePractice } from '@/lib/practice-query';

export const runtime = 'nodejs';

/** 教师端：全班学生练习总览（学习记录 + 优缺点）。 */
export async function GET(request: NextRequest) {
  const session = await getSessionUser(request.cookies);
  if (!session) {
    return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });
  }
  if (session.user.appRole !== 'teacher') {
    return NextResponse.json({ error: '仅教师账号可访问班级学情数据' }, { status: 403 });
  }

  try {
    const rows = await fetchPracticeRows();
    const students = groupByStudent(rows);
    return NextResponse.json({
      students,
      summary: {
        studentCount: students.length,
        ...aggregatePractice(rows),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error('[PracticeOverview] 错误:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
