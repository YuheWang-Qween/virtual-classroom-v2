import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import PracticeDashboard from '@/components/practice/practice-dashboard';
import { getSessionUser } from '@/lib/supabase-auth';
import { fetchPracticeRows, aggregatePractice } from '@/lib/practice-query';

export const metadata: Metadata = {
  title: '我的练习 · 学情分析',
};

export default async function PracticePage() {
  const session = await getSessionUser(await cookies());
  if (!session) redirect('/');
  // 教师身份引导到班级学情页
  if (session.user.appRole !== 'student') redirect('/teacher');

  const sessions = await fetchPracticeRows(session.user.id);
  const displayName =
    session.user.chaoxing.displayName ||
    session.user.profile.displayName ||
    session.user.chaoxing.name ||
    '同学';

  return (
    <PracticeDashboard
      displayName={displayName}
      initialSessions={sessions}
      initialAggregate={aggregatePractice(sessions)}
    />
  );
}
