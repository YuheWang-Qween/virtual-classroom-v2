import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import LoginButton from '@/components/login-button';
import VirtualClassroom from '@/components/virtual-classroom';
import { getChaoxingLoginOptions } from '@/lib/chaoxing-client';
import { COURSE_SUBTITLE, COURSE_TITLE } from '@/lib/math/course-identity';
import { getSessionUser, isLocalDevAuthEnabled } from '@/lib/supabase-auth';

function LoginScreen() {
  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-stone-900 p-5">
      <div
        className="absolute inset-0 bg-cover bg-center"
        style={{ backgroundImage: "url('/bg-blossom.webp')" }}
      />
      <main className="relative flex w-full max-w-md flex-col items-center rounded-lg border border-stone-300/70 bg-[#fffaf3]/95 px-6 py-10 text-center text-stone-800 shadow-2xl sm:px-10">
        <span aria-hidden="true" className="math-unit-circle absolute top-4 right-3 h-14 w-20 sm:top-5 sm:right-5 sm:h-18 sm:w-28" />
        <img src="/school-badge.png" alt="唐山师范学院校徽" className="mb-4 size-16 drop-shadow-lg" />
        <p className="text-sm tracking-[0.18em] text-stone-500">唐山师范学院</p>
        <h1 className="mt-2 font-serif text-2xl font-bold text-[#3d2218] sm:text-4xl">{COURSE_TITLE}</h1>
        <p className="mb-8 mt-2 text-sm tracking-[0.06em] text-[#76503f] sm:text-base">{COURSE_SUBTITLE}</p>
        <LoginButton {...getChaoxingLoginOptions()} />
        {isLocalDevAuthEnabled() && (
          <div className="mt-5 flex w-full max-w-sm flex-col gap-2 border-t border-stone-200 pt-4">
            <p className="text-xs text-stone-500">本地开发调试入口（免超星登录）</p>
            <div className="flex gap-2">
              <a
                href="/api/auth/local-dev?role=student"
                className="flex-1 rounded-lg bg-stone-800 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-stone-700"
              >
                以学生身份进入课堂
              </a>
              <a
                href="/api/auth/local-dev?role=teacher"
                className="flex-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-50"
              >
                以教师身份查看学情
              </a>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default async function HomePage() {
  const session = await getSessionUser(await cookies());
  if (!session) return <LoginScreen />;

  // 教师端仅提供学情查看，不进入模拟授课首页
  if (session.user.appRole === 'teacher') redirect('/teacher');

  return (
    <>
      {/* 会话徽章仅在学科选择页渲染（由 VirtualClassroom 内部控制），课堂/报告页不显示 */}
      <VirtualClassroom user={session.user} />
    </>
  );
}
