/**
 * 学情模块端到端认证态测试（一次性脚本，测试后自动清理）。
 *
 * 覆盖上一轮交付中只验证过"未登录 401"的数据链路：
 * 1. 用 admin API 创建测试学生/教师账号（app_metadata 与真实超星登录一致）
 * 2. 密码登录拿 session，用 @supabase/ssr 相同编码规则构造 coze-supabase-auth Cookie
 * 3. 带真实会话请求 /api/practice/my、/overview、/sessions/[id]、/practice、/teacher
 * 4. 带真实学生会话调用 /api/end-class 验证完整写库链路（报告→分析→saved 事件）
 * 5. 全部结束后清理测试数据与账号
 *
 * 运行：pnpm tsx scripts/e2e-practice-test.ts
 */
import { createServerClient } from '@supabase/ssr';
import type { Session } from '@supabase/supabase-js';
import {
  loadEnv,
  getSupabaseCredentials,
  getSupabaseAdminClient,
} from '@/lib/supabase-client';
import {
  SUPABASE_AUTH_COOKIE_NAME,
  SUPABASE_COOKIE_ENCODING,
} from '@/lib/supabase-cookie-config';

const BASE_URL = `http://localhost:${process.env.DEPLOY_RUN_PORT || '5000'}`;
const TEST_TAG = `e2e-${Date.now()}`;

interface TestUser {
  id: string;
  email: string;
  password: string;
  displayName: string;
  appRole: 'student' | 'teacher';
  cookie?: string;
}

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
  const mark = condition ? 'PASS' : 'FAIL';
  if (!condition) failures += 1;
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function createUser(
  admin: ReturnType<typeof getSupabaseAdminClient>,
  suffix: string,
  appRole: 'student' | 'teacher',
  displayName: string,
): Promise<TestUser> {
  const email = `${TEST_TAG}-${suffix}@e2e-test.local`;
  const password = `E2e-${TEST_TAG}-Pass!`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      app_role: appRole,
      provider: 'chaoxing',
      chaoxing: {
        uid: `e2e-${suffix}`,
        name: displayName,
        displayName,
        fid: '1385',
        orgName: '唐山师范学院',
        role: [{ roleId: 'student', roleName: '学生' }],
        loginNames: [email],
      },
    },
  });
  if (error || !data.user) throw new Error(`创建${appRole}测试账号失败: ${error?.message}`);
  return { id: data.user.id, email, password, displayName, appRole };
}

/** 用与 supabase-ssr.ts 完全一致的选项构造 SSR Cookie 值。 */
async function buildAuthCookie(session: Session): Promise<string> {
  const { url, anonKey } = getSupabaseCredentials();
  let cookieValue = '';
  const client = createServerClient(url, anonKey, {
    cookieEncoding: 'base64url',
    cookieOptions: {
      name: SUPABASE_AUTH_COOKIE_NAME,
      path: '/',
      sameSite: 'lax',
    },
    cookies: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      encode: SUPABASE_COOKIE_ENCODING as any,
      getAll: () => [],
      setAll: (cookies) => {
        for (const cookie of cookies) {
          if (cookie.name === SUPABASE_AUTH_COOKIE_NAME) cookieValue = cookie.value;
        }
      },
    },
  });
  await client.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (!cookieValue) throw new Error('Cookie 构造失败：setSession 未写入 coze-supabase-auth');
  return cookieValue;
}

async function signIn(user: TestUser): Promise<void> {
  const { url, anonKey } = getSupabaseCredentials();
  const client = createServerClient(url, anonKey, {
    cookies: { getAll: () => [], setAll: () => undefined },
  });
  const { data, error } = await client.auth.signInWithPassword({
    email: user.email,
    password: user.password,
  });
  if (error || !data.session) throw new Error(`登录 ${user.email} 失败: ${error?.message}`);
  user.cookie = await buildAuthCookie(data.session);
}

async function http(
  path: string,
  cookie?: string,
  init?: RequestInit,
): Promise<{ status: number; body: string; location: string | null }> {
  const headers = new Headers(init?.headers);
  if (cookie) headers.set('Cookie', `${SUPABASE_AUTH_COOKIE_NAME}=${cookie}`);
  const response = await fetch(`${BASE_URL}${path}`, { ...init, headers, redirect: 'manual' });
  return {
    status: response.status,
    body: await response.text(),
    location: response.headers.get('location'),
  };
}

function parseSse(body: string): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const block of body.split('\n\n')) {
    const line = block.split('\n').find((l) => l.startsWith('data: '));
    if (!line) continue;
    try {
      events.push(JSON.parse(line.slice(6)) as Record<string, unknown>);
    } catch {
      // 忽略无法解析的块
    }
  }
  return events;
}

async function insertPracticeRow(
  admin: ReturnType<typeof getSupabaseAdminClient>,
  row: {
    id: string;
    userId: string;
    displayName: string;
    studentNumber: string;
    subjectId: string;
    subjectName: string;
    daysAgo: number;
    durationSeconds: number;
    analysis: object | null;
  },
): Promise<void> {
  const startedAt = new Date(Date.now() - row.daysAgo * 86400000 - row.durationSeconds * 1000).toISOString();
  const endedAt = new Date(Date.now() - row.daysAgo * 86400000).toISOString();
  const { error } = await admin.from('practice_sessions').insert({
    id: row.id,
    user_id: row.userId,
    display_name: row.displayName,
    student_number: row.studentNumber,
    org_name: '唐山师范学院',
    subject_id: row.subjectId,
    subject_name: row.subjectName,
    textbook_excerpt: `${TEST_TAG} 测试教材内容`,
    started_at: startedAt,
    ended_at: endedAt,
    duration_seconds: row.durationSeconds,
    message_count: 12,
    student_message_count: 18,
    participating_students: 5,
    report_html: `<h1>${TEST_TAG} 测试报告</h1>`,
    analysis: row.analysis,
    created_at: endedAt,
  });
  if (error) throw new Error(`插入测试练习记录失败: ${error.message}`);
}

async function main(): Promise<void> {
  loadEnv();
  const admin = getSupabaseAdminClient();

  // 预清理：上次运行可能被中断留下残留（幂等）
  await admin.from('practice_sessions').delete().like('textbook_excerpt', 'e2e-%');
  const { data: leftoverUsers } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  for (const u of leftoverUsers?.users ?? []) {
    if (u.email?.includes('@e2e-test.local')) {
      await admin.auth.admin.deleteUser(u.id);
    }
  }

  console.log(`\n=== 学情模块端到端测试 (${TEST_TAG}) ===\n`);
  console.log('步骤 1：创建测试账号并登录');
  const student = await createUser(admin, 'stu', 'student', '测试学生一');
  const teacher = await createUser(admin, 'tea', 'teacher', '测试教师');
  await signIn(student);
  await signIn(teacher);
  check('学生登录并构造 Cookie', Boolean(student.cookie));
  check('教师登录并构造 Cookie', Boolean(teacher.cookie));

  console.log('\n步骤 2：预置练习数据');
  const rowA1 = 'aaaa1111-0000-4000-8000-000000000001';
  const rowA2 = 'aaaa1111-0000-4000-8000-000000000002';
  const rowB1 = 'bbbb2222-0000-4000-8000-000000000001';
  const studentBId = 'cccc3333-3333-4333-8333-333333333333';
  await insertPracticeRow(admin, {
    id: rowA1, userId: student.id, displayName: '测试学生一', studentNumber: '202501001',
    subjectId: 'math-middle', subjectName: '中学数学试讲', daysAgo: 2, durationSeconds: 1200,
    analysis: { summary: '课堂节奏稳定', strengths: ['提问清晰'], weaknesses: ['板书较少'], suggestions: ['增加随堂练习'], participationScore: 86, teachingScore: 88 },
  });
  await insertPracticeRow(admin, {
    id: rowA2, userId: student.id, displayName: '测试学生一', studentNumber: '202501001',
    subjectId: 'math', subjectName: '数学', daysAgo: 1, durationSeconds: 900,
    analysis: { summary: '互动明显增多', strengths: ['例题讲解细致'], weaknesses: ['语速偏快'], suggestions: ['给沉默学生更多机会'], participationScore: 92, teachingScore: 80 },
  });
  await insertPracticeRow(admin, {
    id: rowB1, userId: studentBId, displayName: '测试学生二', studentNumber: '202501002',
    subjectId: 'math-college', subjectName: '大学专业课讲解', daysAgo: 3, durationSeconds: 1500,
    analysis: { summary: '课堂氛围活跃', strengths: ['情境创设好'], weaknesses: ['纪律管理待加强'], suggestions: ['明确发言规则'], participationScore: 90, teachingScore: 84 },
  });
  console.log('已插入 3 条练习记录（学生一 2 条 / 学生二 1 条）');

  console.log('\n步骤 3：学生端 /api/practice/my');
  const myRes = await http('/api/practice/my', student.cookie);
  let myOk = false;
  let mySessions = 0;
  let myTotal = 0;
  try {
    const payload = JSON.parse(myRes.body) as { sessions?: unknown[]; aggregate?: { totalSessions?: number; totalSeconds?: number } };
    mySessions = payload.sessions?.length ?? -1;
    myTotal = payload.aggregate?.totalSeconds ?? -1;
    myOk = myRes.status === 200 && mySessions === 2 && myTotal === 2100;
  } catch {
    myOk = false;
  }
  check(`GET /api/practice/my（学生）`, myOk, `status=${myRes.status} sessions=${mySessions} totalSeconds=${myTotal}`);

  const myTeacherRes = await http('/api/practice/my', teacher.cookie);
  check(`GET /api/practice/my（教师应 403）`, myTeacherRes.status === 403, `status=${myTeacherRes.status}`);

  console.log('\n步骤 4：教师端 /api/practice/overview');
  const ovRes = await http('/api/practice/overview', teacher.cookie);
  let ovOk = false;
  let ovDetail = '';
  try {
    const payload = JSON.parse(ovRes.body) as {
      students?: Array<{ displayName?: string; aggregate?: { totalSessions?: number }; latestAnalysis?: { weaknesses?: string[] } | null }>;
      summary?: { studentCount?: number; totalSessions?: number };
    };
    const students = payload.students ?? [];
    const stu1 = students.find((s) => s.displayName === '测试学生一');
    const stu2 = students.find((s) => s.displayName === '测试学生二');
    ovOk = ovRes.status === 200
      && payload.summary?.studentCount === 2
      && stu1?.aggregate?.totalSessions === 2
      && stu2?.aggregate?.totalSessions === 1
      && Array.isArray(stu1?.latestAnalysis?.weaknesses);
    ovDetail = `status=${ovRes.status} studentCount=${payload.summary?.studentCount} stu1=${stu1?.aggregate?.totalSessions} stu2=${stu2?.aggregate?.totalSessions}`;
  } catch {
    ovOk = false;
    ovDetail = `status=${ovRes.status}`;
  }
  check(`GET /api/practice/overview（教师）`, ovOk, ovDetail);

  const ovStudentRes = await http('/api/practice/overview', student.cookie);
  check(`GET /api/practice/overview（学生应 403）`, ovStudentRes.status === 403, `status=${ovStudentRes.status}`);

  console.log('\n步骤 5：单条详情 /api/practice/sessions/[id]');
  const detailRes = await http(`/api/practice/sessions/${rowA1}`, student.cookie);
  let detailOk = false;
  try {
    const payload = JSON.parse(detailRes.body) as { record?: { report_html?: string; subject_name?: string } };
    detailOk = detailRes.status === 200
      && Boolean(payload.record?.report_html?.includes(TEST_TAG))
      && payload.record?.subject_name === '中学数学试讲';
  } catch {
    detailOk = false;
  }
  check(`本人读取自己的记录`, detailOk, `status=${detailRes.status}`);

  const detailTeacherRes = await http(`/api/practice/sessions/${rowB1}`, teacher.cookie);
  check(`教师读取他人记录`, detailTeacherRes.status === 200, `status=${detailTeacherRes.status}`);

  const detailOtherRes = await http(`/api/practice/sessions/${rowB1}`, student.cookie);
  check(`学生读取他人记录应 403`, detailOtherRes.status === 403, `status=${detailOtherRes.status}`);

  console.log('\n步骤 6：页面渲染');
  const practicePage = await http('/practice', student.cookie);
  check(`GET /practice（学生）`, practicePage.status === 200, `status=${practicePage.status}`);
  const practicePageTeacher = await http('/practice', teacher.cookie);
  check(`GET /practice（教师应 307 跳首页）`, practicePageTeacher.status === 307 && (practicePageTeacher.location ?? '').startsWith('/'), `status=${practicePageTeacher.status} loc=${practicePageTeacher.location}`);
  const teacherPage = await http('/teacher', teacher.cookie);
  check(`GET /teacher（教师）`, teacherPage.status === 200, `status=${teacherPage.status}`);
  const teacherPageStudent = await http('/teacher', student.cookie);
  check(`GET /teacher（学生应 307 跳首页）`, teacherPageStudent.status === 307, `status=${teacherPageStudent.status}`);

  console.log('\n步骤 7：下课接口完整写库链路（LLM 报告 + 学情分析落库 + saved 事件）');
  const endRes = await http('/api/end-class', student.cookie, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject: { id: 'math-college', name: '大学专业课讲解', teachingStyle: '数学专业课讲解' },
      textbook: `${TEST_TAG} 函数极限的定义`,
      messages: [
        { role: 'teacher', content: '我们先看 x 趋于 0 时 sin x / x 的极限。', timestamp: Date.now() - 300000 },
        { role: 'assistant', content: '那这个极限的值是 1 吗？', studentId: 's1', studentName: '李思远', timestamp: Date.now() - 280000 },
        { role: 'teacher', content: '对，可以用夹逼准则来证明。', timestamp: Date.now() - 270000 },
        { role: 'assistant', content: '为什么不能直接代入 x 等于 0？', studentId: 's2', studentName: '王小雅', timestamp: Date.now() - 260000 },
      ],
      startTime: Date.now() - 300000,
    }),
  });
  const events = parseSse(endRes.body);
  const doneEvent = events.find((e) => e.type === 'done');
  const savedEvent = events.find((e) => e.type === 'saved');
  const hasHtml = typeof doneEvent?.html === 'string' && (doneEvent.html as string).length > 200;
  check(`end-class 学生身份返回报告 HTML`, endRes.status === 200 && hasHtml, `status=${endRes.status} htmlLen=${(doneEvent?.html as string | undefined)?.length ?? 0}`);
  check(`end-class 推送 saved 事件`, savedEvent?.saved === true, `saved=${String(savedEvent?.saved)} msg=${String(savedEvent?.message ?? '')}`);

  const endRecordId = typeof savedEvent?.recordId === 'string' ? savedEvent.recordId : null;
  if (endRecordId) {
    const { data: savedRow } = await admin
      .from('practice_sessions')
      .select('id, user_id, subject_name, analysis, report_html')
      .eq('id', endRecordId)
      .maybeSingle();
    const analysis = savedRow?.analysis as { strengths?: unknown[]; weaknesses?: unknown[]; teachingScore?: number } | null;
    check(
      '练习记录已落库且学情分析完整',
      Boolean(savedRow)
        && savedRow?.user_id === student.id
        && savedRow?.subject_name === '大学专业课讲解'
        && Array.isArray(analysis?.strengths)
        && Array.isArray(analysis?.weaknesses)
        && typeof analysis?.teachingScore === 'number',
    );
  } else {
    check('练习记录已落库且学情分析完整', false, '未拿到 recordId');
  }

  const endTeacherRes = await http('/api/end-class', teacher.cookie, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subject: { id: 'math-college', name: '大学专业课讲解', teachingStyle: '数学专业课讲解' },
      textbook: '教师演示课',
      messages: [],
      startTime: Date.now() - 60000,
    }),
  });
  const teacherEvents = parseSse(endTeacherRes.body);
  check(
    'end-class 教师演示课不入库（无 saved 落库事件）',
    endTeacherRes.status === 200 && !teacherEvents.some((e) => e.type === 'saved' && e.saved === true),
    `status=${endTeacherRes.status}`,
  );

  console.log('\n步骤 8：清理测试数据');
  await admin.from('practice_sessions').delete().in('id', [rowA1, rowA2, rowB1, ...(endRecordId ? [endRecordId] : [])]);
  await admin.from('practice_sessions').delete().eq('display_name', '测试学生一').like('textbook_excerpt', `${TEST_TAG}%`);
  await admin.auth.admin.deleteUser(student.id);
  await admin.auth.admin.deleteUser(teacher.id);
  const { count } = await admin.from('practice_sessions').select('id', { count: 'exact', head: true }).like('textbook_excerpt', `${TEST_TAG}%`);
  check('测试数据已清理', count === 0, `剩余=${count ?? 0}`);

  console.log(`\n=== 测试完成：${failures === 0 ? '全部通过' : `${failures} 项失败`} ===\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error('端到端测试执行异常:', error);
  process.exit(1);
});
