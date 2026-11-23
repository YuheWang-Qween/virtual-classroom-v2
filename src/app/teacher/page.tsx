import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import TeacherDashboard from '@/components/practice/teacher-dashboard';
import { getSessionUser } from '@/lib/supabase-auth';
import { fetchPracticeRows, groupByStudent, aggregatePractice } from '@/lib/practice-query';

export const metadata: Metadata = {
  title: '教师端 · 班级学情总览',
};

export default async function TeacherPage() {
  const session = await getSessionUser(await cookies());
  if (!session) redirect('/');
  // 学生身份引导到个人学情页
  if (session.user.appRole !== 'teacher') redirect('/practice');

  const rows = await fetchPracticeRows();
  const students = groupByStudent(rows);
  const summary = {
    studentCount: students.length,
    ...aggregatePractice(rows),
  };

  return (
    <TeacherDashboard initialStudents={students} initialSummary={summary} />
  );
}
