/**
 * 课堂报告数据图表验证（一次性脚本，测试后自动清理账号）。
 *
 * 验证：/api/end-class 生成的报告 HTML 中包含
 * 1. 雷达图 SVG（"课堂五维评估"、维度标签"参与广度"等）
 * 2. 活跃度折线图 SVG（"课堂活跃度走势"）
 * 3. 占位符已被替换（不残留 <!--CHART:VISUAL-->）
 *
 * 用教师身份测试：演示课不入库，无数据清理负担。
 * 运行：pnpm tsx scripts/e2e-report-chart-test.ts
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
const TEST_TAG = `e2e-chart-${Date.now()}`;

let failures = 0;
function check(name: string, condition: boolean, detail?: string): void {
  const mark = condition ? 'PASS' : 'FAIL';
  if (!condition) failures += 1;
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<void> {
  loadEnv();
  const admin = getSupabaseAdminClient();

  // 1. 创建测试教师账号并登录
  const email = `${TEST_TAG}@e2e-test.local`;
  const password = `E2e-${TEST_TAG}-Pass!`;
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      app_role: 'teacher',
      provider: 'chaoxing',
      chaoxing: {
        uid: `e2e-${TEST_TAG}`,
        name: '图表测试教师',
        displayName: '图表测试教师',
        fid: '1385',
        orgName: '唐山师范学院',
        role: [{ roleId: 'teacher', roleName: '教师' }],
        loginNames: [email],
      },
    },
  });
  if (createErr || !created.user) throw new Error(`创建测试账号失败: ${createErr?.message}`);

  const { url, anonKey } = getSupabaseCredentials();
  const anon = createServerClient(url, anonKey, {
    cookies: { getAll: () => [], setAll: () => undefined },
  });
  const { data: signedIn, error: signInErr } = await anon.auth.signInWithPassword({ email, password });
  if (signInErr || !signedIn.session) throw new Error(`登录失败: ${signInErr?.message}`);

  // 与 supabase-ssr.ts 一致的 Cookie 构造
  let cookieValue = '';
  const ssr = createServerClient(url, anonKey, {
    cookieEncoding: 'base64url',
    cookieOptions: { name: SUPABASE_AUTH_COOKIE_NAME, path: '/', sameSite: 'lax' },
    cookies: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      encode: SUPABASE_COOKIE_ENCODING as any,
      getAll: () => [],
      setAll: (cookies) => {
        for (const c of cookies) if (c.name === SUPABASE_AUTH_COOKIE_NAME) cookieValue = c.value;
      },
    },
  });
  const session: Session = signedIn.session;
  await ssr.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (!cookieValue) throw new Error('Cookie 构造失败');
  const cookie = `${SUPABASE_AUTH_COOKIE_NAME}=${cookieValue}`;

  try {
    // 2. 构造 12 分钟课堂对话（5 老师 6 学生，多学生多时段发言）
    const startTime = Date.now() - 12 * 60 * 1000;
    const t = (sec: number): number => startTime + sec * 1000;
    const messages = [
      { role: 'teacher', content: '同学们，今天我们学习《静夜思》。', timestamp: t(10) },
      { role: 'student', content: '老师我知道这首诗！是李白写的。', studentId: 's01', studentName: '刘子轩', timestamp: t(60) },
      { role: 'teacher', content: '没错，那这首诗写了什么景色呢？', timestamp: t(130) },
      { role: 'student', content: '写了月光，还有霜。', studentId: 's03', studentName: '王美琳', timestamp: t(200) },
      { role: 'student', content: '还有月亮！床前明月光嘛。', studentId: 's06', studentName: '李浩然', timestamp: t(260) },
      { role: 'teacher', content: '很好，大家再想想诗人为什么思念家乡？', timestamp: t(340) },
      { role: 'student', content: '因为他一个人在外面，想家了。', studentId: 's09', studentName: '赵雅婷', timestamp: t(420) },
      { role: 'teacher', content: '说得真好。我们一起有感情地朗读一遍。', timestamp: t(500) },
      { role: 'student', content: '床前明月光，疑是地上霜！', studentId: 's12', studentName: '周子墨', timestamp: t(560) },
      { role: 'student', content: '举头望明月，低头思故乡。', studentId: 's05', studentName: '陈思琪', timestamp: t(600) },
      { role: 'teacher', content: '大家读得很有感情，下课。', timestamp: t(660) },
    ];

    // 3. 调用 end-class 收集 SSE
    console.log('调用 /api/end-class（教师演示课，不入库）...');
    const response = await fetch(`${BASE_URL}/api/end-class`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        subject: { id: 'chinese', name: '语文', teachingStyle: '语文课' },
        textbook: '《静夜思》李白：床前明月光，疑是地上霜。举头望明月，低头思故乡。',
        messages,
        startTime,
      }),
    });
    if (!response.ok || !response.body) {
      throw new Error(`end-class 接口 ${response.status}: ${await response.text()}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let raw = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }

    let reportHtml = '';
    let savedEventSeen = false;
    for (const line of raw.split('\n')) {
      if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
      try {
        const event = JSON.parse(line.slice(6)) as { type?: string; html?: string };
        if (event.type === 'done' && typeof event.html === 'string') reportHtml = event.html;
        if (event.type === 'saved') savedEventSeen = true;
      } catch {
        /* 忽略非完整行 */
      }
    }

    // 4. 验证图表注入
    check('拿到完整报告 HTML', reportHtml.length > 200, `长度 ${reportHtml.length}`);
    check('包含可视化区块标题', reportHtml.includes('课堂数据可视化'));
    check('包含 KPI 指标卡', reportHtml.includes('学生发言（次）') && reportHtml.includes('参与学生（人）'));
    check('包含雷达图 SVG', reportHtml.includes('<svg') && reportHtml.includes('课堂五维评估雷达图'));
    check('雷达图含维度标签', reportHtml.includes('参与广度') && reportHtml.includes('互动频次'));
    check('包含五维评分明细（进度条+综合得分）', reportHtml.includes('五维评分明细') && reportHtml.includes('综合得分'));
    check('包含全班发言排行', reportHtml.includes('全班发言排行') && reportHtml.includes('未发言'));
    check('发言排行含沉默学生（s04 张可馨 0 次）', reportHtml.includes('张可馨'));
    check('包含师生互动环形图', reportHtml.includes('师生互动占比') && reportHtml.includes('条师生消息'));
    check('包含折线图 SVG', reportHtml.includes('课堂活跃度走势'));
    check('折线图含时间轴数据', reportHtml.includes('<polyline'));
    check('占位符已替换', !reportHtml.includes('<!--CHART:VISUAL-->'));
    check('教师演示课不入库（无 saved 事件）', !savedEventSeen);

    const svgCount = (reportHtml.match(/<svg/g) ?? []).length;
    check('SVG 图表数量 >= 3（雷达+环形+折线）', svgCount >= 3, `实际 ${svgCount} 个`);
    console.log(`\n报告中共 ${svgCount} 个 SVG 图表`);
  } finally {
    // 5. 清理测试账号
    await admin.auth.admin.deleteUser(created.user.id);
    console.log('测试账号已清理');
  }

  console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('E2E 失败:', err);
  process.exit(1);
});
