/**
 * 数学虚拟课堂 AI 功能端到端实测（一次性脚本，测试后自动清理）。
 *
 * 实测四项 AI 能力（对应功能清单 7/8、10/11/12/13、16、18/22/23）：
 * 1. 公式板书   POST /api/board            口述 → 文字块 + LaTeX 推导步
 * 2. 学生举手   POST /api/chat (lecture)   讲授触发，学生举手/发言
 * 3. 点名与追问 POST /api/chat (call_on)   点名学生回答
 * 4. 图片题识别 POST /api/recognize-question 题目图片 → 题面转写
 * 5. 新下课报告 POST /api/end-class (SSE)  知识点覆盖/育人目标/选题匹配 + 图表注入 + 落库
 *
 * 运行：pnpm tsx scripts/e2e-math-classroom-test.ts
 */
import sharp from 'sharp';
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
import { toSpokenText } from '@/lib/math/latex';

const BASE_URL = `http://localhost:${process.env.DEPLOY_RUN_PORT || '5000'}`;
const TEST_TAG = `math-e2e-${Date.now()}`;

interface TestUser {
  id: string;
  email: string;
  password: string;
  displayName: string;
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
  displayName: string,
): Promise<TestUser> {
  const email = `${TEST_TAG}-${suffix}@e2e-test.local`;
  const password = `E2e-${TEST_TAG}-Pass!`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      app_role: 'student',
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
  if (error || !data.user) throw new Error(`创建测试账号失败: ${error?.message}`);
  return { id: data.user.id, email, password, displayName };
}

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
  if (!cookieValue) throw new Error('Cookie 构造失败');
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
  if (error || !data.session) throw new Error(`登录失败: ${error?.message}`);
  user.cookie = await buildAuthCookie(data.session);
}

async function postJson(
  path: string,
  cookie: string,
  body: unknown,
): Promise<{ status: number; body: string }> {
  const response = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `${SUPABASE_AUTH_COOKIE_NAME}=${cookie}`,
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.text() };
}

function parseSse(body: string): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const block of body.split('\n\n')) {
    const line = block.split('\n').find((l) => l.startsWith('data: '));
    if (!line) continue;
    try {
      events.push(JSON.parse(line.slice(6)) as Record<string, unknown>);
    } catch {
      // 无法解析的块跳过
    }
  }
  return events;
}

const MATH_LESSON = {
  scene: 'middle' as const,
  volumeLabel: '人教版（2024）八年级下册',
  unitTitle: '第十七章 勾股定理',
  lessonTitle: '17.1 勾股定理（第 1 课时）',
  title: '17.1 勾股定理（第 1 课时）',
  goal: '经历勾股定理的探究过程，体会数形结合思想，感受中国古代数学成就，增强民族自豪感',
  notes: '直角三角形两直角边平方和等于斜边平方；赵爽弦图验证',
};

async function main(): Promise<void> {
  loadEnv();
  const admin = getSupabaseAdminClient();

  // 预清理：中断残留（幂等）
  await admin.from('practice_sessions').delete().like('textbook_excerpt', 'math-e2e-%');
  const { data: leftover } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
  for (const u of leftover?.users ?? []) {
    if (u.email?.includes('@e2e-test.local')) await admin.auth.admin.deleteUser(u.id);
  }

  console.log(`\n=== 数学课堂 AI 功能实测 (${TEST_TAG}) ===\n`);
  console.log('步骤 0：测试账号');
  const student = await createUser(admin, 'stu', '测试学生');
  await signIn(student);
  check('学生登录并构造会话 Cookie', Boolean(student.cookie));
  const cookie = student.cookie as string;

  // ---------- 0.4 公式口语化（纯函数，TTS 前清洗） ----------
  console.log('\n步骤 0.4：toSpokenText 公式转口语（纯函数）');
  check('分式 \\frac{1}{2} → 2分之1', toSpokenText('\\frac{1}{2}') === '2分之1', toSpokenText('\\frac{1}{2}'));
  check('幂 x^2 → x的平方', toSpokenText('x^2') === 'x的平方', toSpokenText('x^2'));
  check('定界符 \\(x^2\\) → x的平方', toSpokenText('\\(x^2\\)') === 'x的平方', toSpokenText('\\(x^2\\)'));
  check('根式 \\sqrt{3} → 根号3', toSpokenText('\\sqrt{3}') === '根号3', toSpokenText('\\sqrt{3}'));
  check('裸记号 √3 → 根号3', toSpokenText('√3') === '根号3', toSpokenText('√3'));
  const mixed = toSpokenText('解方程 \\(\\frac{1}{2}x+1=5\\)');
  check('混合句保留正文并转写分式', mixed.includes('解方程') && mixed.includes('2分之1'), mixed);
  const residue = toSpokenText('\\oint x^{10}dx');
  check('未识别命令不读出反斜杠', !residue.includes('\\') && residue.includes('的10次方'), residue);
  check('纯文本原样保留', toSpokenText('请回答下面的问题') === '请回答下面的问题', toSpokenText('请回答下面的问题'));

  // ---------- 0.5 电子课本单页接口（按页加载性能优化） ----------
  console.log('\n步骤 0.5：电子课本单页 GET /api/textbook/[v]/page/[p]');
  const pageUrl = `${BASE_URL}/api/textbook/j8a/page/1`;
  const pageRes = await fetch(pageUrl, { headers: { Cookie: `${SUPABASE_AUTH_COOKIE_NAME}=${cookie}` } });
  const pageBytes = Number(pageRes.headers.get('content-length') ?? '0');
  const totalPagesHeader = pageRes.headers.get('x-total-pages');
  check('单页接口返回 200 且为 PDF', pageRes.status === 200 && pageRes.headers.get('content-type')?.includes('application/pdf') === true);
  check('返回总页数头（X-Total-Pages）', Boolean(totalPagesHeader && Number(totalPagesHeader) > 100), `totalPages=${totalPagesHeader ?? '缺失'}`);
  check('单页体积合理（<2MB，远小于整册 9MB+）', pageBytes > 20 * 1024 && pageBytes < 2 * 1024 * 1024, `${(pageBytes / 1024).toFixed(0)}KB`);
  const pageRes2 = await fetch(pageUrl, { headers: { Cookie: `${SUPABASE_AUTH_COOKIE_NAME}=${cookie}` } });
  await pageRes2.body?.cancel();
  check('二次请求命中缓存（200）', pageRes2.status === 200);
  const overRes = await fetch(`${BASE_URL}/api/textbook/j8a/page/999`, { headers: { Cookie: `${SUPABASE_AUTH_COOKIE_NAME}=${cookie}` } });
  check('越界页返回 4xx', overRes.status >= 400 && overRes.status < 500);
  const readerRes = await fetch(`${BASE_URL}/textbook/j8a?page=1`, { headers: { Cookie: `${SUPABASE_AUTH_COOKIE_NAME}=${cookie}` }, redirect: 'manual' });
  await readerRes.body?.cancel();
  check('内置阅读器页面登录可访问', readerRes.status === 200 || readerRes.status === 307);

  // ---------- 0.6 对应课标摘录 ----------
  console.log('\n步骤 0.6：对应课标 POST /api/standard-context');
  const stdRes = await postJson('/api/standard-context', cookie, {
    lesson: {
      scene: 'middle',
      stage: 'junior',
      volumeId: 'j9a',
      volumeLabel: '人教版 2024 九年级上册',
      unitTitle: '综合与实践 高铁列车运行中的数量关系',
      lessonTitle: '综合与实践 高铁列车运行中的数量关系',
      title: '综合与实践 高铁列车运行中的数量关系',
    },
  });
  const stdData = stdRes.status === 200 ? (JSON.parse(stdRes.body) as { title: string | null; text: string | null }) : null;
  check('课标接口返回 200', stdRes.status === 200);
  check(
    '返回课标标题与摘录（含内容要求/核心素养）',
    Boolean(stdData?.title && stdData?.text && stdData.text.includes('内容要求') && stdData.text.includes('核心素养')),
    stdData?.title ?? '无',
  );
  const stdCollegeRes = await postJson('/api/standard-context', cookie, {
    lesson: { scene: 'college', collegeEntry: 'topic', topic: '极限', title: '极限' },
  });
  const stdCollegeData = stdCollegeRes.status === 200 ? (JSON.parse(stdCollegeRes.body) as { text: string | null }) : null;
  check('大学场景无课标返回 null', stdCollegeRes.status === 200 && stdCollegeData?.text === null);
  const stdAnonRes = await fetch(`${BASE_URL}/api/standard-context`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lesson: { scene: 'middle', title: 'x' } }),
  });
  await stdAnonRes.body?.cancel();
  check('未登录访问返回 401', stdAnonRes.status === 401);

  // ---------- 0.7 育人目标 AI 批阅 ----------
  console.log('\n步骤 0.7：育人目标批阅 POST /api/goal-review');
  const reviewLesson = {
    scene: 'middle' as const,
    stage: 'junior' as const,
    volumeId: 'j8a',
    volumeLabel: '人教版 2024 八年级上册',
    unitTitle: '第十四章 整式的乘法与因式分解',
    lessonTitle: '14.3 因式分解（第 1 课时）',
    title: '14.3 因式分解（第 1 课时）',
  };
  const reviewGoodRes = await postJson('/api/goal-review', cookie, {
    lesson: reviewLesson,
    goal: '经历把整式乘法反过来得到因式分解的过程，发展逆向思维和观察能力，能说出整式乘法与因式分解的联系与区别',
  });
  const reviewEvents = reviewGoodRes.status === 200 ? parseSse(reviewGoodRes.body) : [];
  const reviewContent = reviewEvents
    .map((e) => (typeof e.content === 'string' ? e.content : ''))
    .join('');
  check('批阅接口返回 200 SSE', reviewGoodRes.status === 200 && reviewGoodRes.body.includes('data: '));
  check(
    '返回批阅内容且带完成事件（含点评与修改方向）',
    reviewContent.length > 40 && reviewEvents.some((e) => e.type === 'done') && !reviewEvents.some((e) => e.error),
    `批阅 ${reviewContent.length} 字`,
  );
  const reviewEmptyRes = await postJson('/api/goal-review', cookie, { lesson: reviewLesson, goal: '   ' });
  check('空育人目标返回 400', reviewEmptyRes.status === 400);
  const reviewCollegeRes = await postJson('/api/goal-review', cookie, {
    lesson: { scene: 'college', collegeEntry: 'topic', topic: '极限', title: '极限' },
    goal: '理解极限的描述性定义',
  });
  check('大学场景返回 400', reviewCollegeRes.status === 400);
  const reviewAnonRes = await fetch(`${BASE_URL}/api/goal-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lesson: reviewLesson, goal: '发展推理能力' }),
  });
  await reviewAnonRes.body?.cancel();
  check('未登录批阅返回 401', reviewAnonRes.status === 401);

  // ---------- 1. 公式板书 ----------
  console.log('\n步骤 1：公式板书 POST /api/board');
  const boardRes = await postJson('/api/board', cookie, {
    utterance:
      '我们来看勾股定理。在一个直角三角形里，如果两条直角边分别是 a 和 b，斜边是 c，那么 a 的平方加 b 的平方就等于 c 的平方。我国古代的赵爽用弦图验证了这个结论。',
    topic: '勾股定理',
  });
  const boardOk = boardRes.status === 200;
  let boardBlocks: Array<{ type: string; text?: string; latex?: string }> = [];
  try {
    const parsed = JSON.parse(boardRes.body) as { blocks?: typeof boardBlocks };
    boardBlocks = parsed.blocks ?? [];
  } catch {
    // 解析失败视为无块
  }
  const mathBlocks = boardBlocks.filter((b) => b.type === 'math');
  check('板书接口返回 200', boardOk, boardRes.status !== 200 ? boardRes.body.slice(0, 120) : undefined);
  check('板书含 LaTeX 公式块', mathBlocks.length > 0, mathBlocks.map((b) => b.latex).join(' | '));
  check(
    '公式包含 a²+b²=c² 结构',
    mathBlocks.some((b) => /a\^?\{?2\}?.*b\^?\{?2\}?/i.test(b.latex ?? '')),
  );
  check(
    '公式无坏命令（已清洗 \\rac 等笔误）',
    mathBlocks.every((b) => !/\\(rac|frca)(?![a-zA-Z])|(?<![a-zA-Z\\])(frac|sqrt|lim)(?=\s*[_{])/.test(b.latex ?? '')),
    mathBlocks.map((b) => b.latex).join(' | ').slice(0, 120),
  );
  check(
    '长讲授内容不允许判为空板书（防漏条目保险丝）',
    boardBlocks.length > 0 || JSON.parse(boardRes.body).fallback === true,
    boardRes.body.slice(0, 120),
  );

  // ---------- 1.2 重复强调内容仍应输出（回归：板书漏新条目） ----------
  console.log('\n步骤 1.2：板书重复强调回归 POST /api/board');
  const boardRepeatRes = await postJson('/api/board', cookie, {
    utterance:
      '再强调一遍，同学们注意，我们刚才讲的重点：直角三角形中两条直角边的平方和等于斜边的平方，这就是勾股定理的核心结论，请大家务必记住。',
    recent: ['a^{2}+b^{2}=c^{2}', '勾股定理：在直角三角形中，两直角边 a、b 与斜边 c 满足 a²+b²=c²'],
    topic: '勾股定理',
  });
  let repeatBlocks: Array<{ type: string }> = [];
  let repeatFallback = false;
  try {
    const parsed = JSON.parse(boardRepeatRes.body) as { blocks?: typeof repeatBlocks; fallback?: boolean };
    repeatBlocks = parsed.blocks ?? [];
    repeatFallback = parsed.fallback === true;
  } catch {
    // 解析失败视为无块
  }
  check(
    '与已有板书相近的重复强调仍输出新条目',
    boardRepeatRes.status === 200 && (repeatBlocks.length > 0 || repeatFallback),
    boardRepeatRes.body.slice(0, 160),
  );

  // ---------- 1.3 纯管理话也必须上板书（所有语音都进板书） ----------
  const boardAdminRes = await postJson('/api/board', cookie, {
    utterance: '好，大家坐好，我们开始上课。',
    topic: '勾股定理',
  });
  let adminBlocks: Array<{ type: string; text?: string }> = [];
  let adminFallback = false;
  try {
    const parsed = JSON.parse(boardAdminRes.body) as { blocks?: typeof adminBlocks; fallback?: boolean };
    adminBlocks = parsed.blocks ?? [];
    adminFallback = parsed.fallback === true;
  } catch {
    // 解析失败视为无块
  }
  check(
    '管理话也必须输出非空板书块',
    boardAdminRes.status === 200 && adminBlocks.length > 0,
    boardAdminRes.body.slice(0, 120),
  );

  // ---------- 2. 学生举手（lecture 触发） ----------
  console.log('\n步骤 2：学生举手 POST /api/chat (lecture)');
  const lectureRes = await postJson('/api/chat', cookie, {
    message:
      '同学们，我们来看勾股定理。直角三角形两直角边是 a 和 b，斜边是 c，那么 a 的平方加 b 的平方等于 c 的平方。这就是今天要学的勾股定理。',
    trigger: 'lecture',
    lesson: MATH_LESSON,
    keyPoints: ['勾股定理内容与符号语言', '赵爽弦图验证', '勾股定理的简单应用'],
    segmentsSinceLastHand: 3,
  });
  const lectureEvents = parseSse(lectureRes.body);
  const lectureReplies = lectureEvents.filter((e) => e.type === 'student_reply');
  const lectureHands = lectureEvents.filter((e) => e.type === 'hand_raise');
  check('chat 接口返回 SSE 事件', lectureEvents.length > 0, `共 ${lectureEvents.length} 个事件`);
  check('讲授触发有学生发言/举手', lectureReplies.length > 0 || lectureHands.length > 0, `发言 ${lectureReplies.length}，举手 ${lectureHands.length}`);
  const replyNames = lectureReplies
    .map((e) => (typeof e.studentName === 'string' ? e.studentName : String(e.studentId ?? '')))
    .filter(Boolean);
  console.log(`    讲授片段响应 → 发言: ${replyNames.join('、') || '无'} / 举手: ${lectureHands.map((h) => `${h.studentId}(${h.kind})`).join('、') || '无'}`);

  // ---------- 3. 点名回答（call_on 触发） ----------
  console.log('\n步骤 3：点名回答 POST /api/chat (call_on)');
  const callRes = await postJson('/api/chat', cookie, {
    message: '林小雨，你来回答一下：勾股定理用符号语言怎么表述？',
    trigger: 'call_on',
    calledStudentId: 's01',
    lesson: MATH_LESSON,
    history: [
      { role: 'user', content: '同学们，我们来看勾股定理。直角三角形两直角边 a、b，斜边 c，a 的平方加 b 的平方等于 c 的平方。' },
    ],
  });
  const callEvents = parseSse(callRes.body);
  const callReplies = callEvents.filter((e) => e.type === 'student_reply');
  const calledReplied = callReplies.some(
    (e) => e.studentId === 's01' || e.studentName === '林小雨',
  );
  check('点名后有点名学生发言', callReplies.length > 0, `${callReplies.length} 条发言`);
  check('发言来自被点名学生 s01（林小雨）', calledReplied, replyOf(callReplies[0]));
  console.log(`    点名响应 → ${callReplies.map((e) => `${e.studentName ?? e.studentId}: ${String(e.content ?? '').slice(0, 40)}`).join(' / ')}`);

  // ---------- 4. 追问（点名举手学生，由他说出疑问） ----------
  console.log('\n步骤 4：追问处理 POST /api/chat (call_on 点名举手学生)');
  const followRes = await postJson('/api/chat', cookie, {
    message: '王美琳，我看到你举手了，说说你的疑问。',
    trigger: 'call_on',
    calledStudentId: 's03',
    lesson: MATH_LESSON,
    pendingHands: [{ studentId: 's03', kind: 'question' }],
    history: [
      { role: 'user', content: '直角三角形两直角边 a、b，斜边 c，a 的平方加 b 的平方等于 c 的平方，这是勾股定理。' },
      { role: 'user', content: '我们用赵爽弦图来验证：四个直角三角形拼成一个大正方形，中间小正方形边长是 b 减 a，看面积关系。' },
    ],
  });
  const followEvents = parseSse(followRes.body);
  const followReplies = followEvents.filter((e) => e.type === 'student_reply');
  check('点名举手学生后有其发言', followReplies.length > 0, `${followReplies.length} 条发言`);
  const followedByCalled = followReplies.some(
    (e) => e.studentId === 's03' || e.studentName === '王美琳',
  );
  check('发言来自举手学生 s03（王美琳）', followedByCalled, replyOf(followReplies[0]));
  const hasQuestionLikeReply = followReplies.some((e) =>
    /[？?]|为什么|怎么|是不是|如果|那|面积/.test(String(e.content ?? '')),
  );
  check('发言内容包含具体疑问/追问语气', hasQuestionLikeReply);
  console.log(`    追问响应 → ${followReplies.map((e) => `${e.studentName ?? e.studentId}: ${String(e.content ?? '').slice(0, 50)}`).join(' / ')}`);

  // ---------- 5. 图片题识别 ----------
  console.log('\n步骤 5：图片题识别 POST /api/recognize-question');
  const questionSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="420">
  <rect width="900" height="420" fill="white"/>
  <text x="50" y="90" font-size="34" font-weight="bold" font-family="WenQuanYi Zen Hei" fill="#111">19. 解下列方程：</text>
  <text x="60" y="180" font-size="32" font-family="WenQuanYi Zen Hei" fill="#111">(1) x² − 5x + 6 = 0</text>
  <text x="60" y="260" font-size="32" font-family="WenQuanYi Zen Hei" fill="#111">(2) (x − 2)² = 3x</text>
  <text x="50" y="350" font-size="28" font-family="WenQuanYi Zen Hei" fill="#333">并写出每个方程的实数根。</text>
</svg>`;
  const pngBuffer = await sharp(Buffer.from(questionSvg)).png().toBuffer();
  const dataUrl = `data:image/png;base64,${pngBuffer.toString('base64')}`;
  const recogRes = await postJson('/api/recognize-question', cookie, { image: dataUrl });
  const recogOk = recogRes.status === 200;
  let recogText = '';
  try {
    recogText = (JSON.parse(recogRes.body) as { text?: string }).text ?? '';
  } catch {
    // 识别失败
  }
  check('图片题识别返回 200', recogOk, recogRes.status !== 200 ? recogRes.body.slice(0, 120) : undefined);
  check('识别结果包含方程要素', /x/.test(recogText) && /[0-9]/.test(recogText), recogText.slice(0, 80));
  console.log(`    识别结果 → ${recogText.slice(0, 120)}`);

  // ---------- 6. 新下课报告（SSE + 图表 + 落库） ----------
  console.log('\n步骤 6：下课报告 POST /api/end-class');
  const now = Date.now();
  const endClassBody = {
    subject: { id: 'math-middle', name: '中学数学', teachingStyle: '讲授 + 随堂互动' },
    textbook:
      '勾股定理：直角三角形两直角边 a、b 的平方和等于斜边 c 的平方，即 a²+b²=c²。赵爽弦图验证。应用：已知两边求第三边。',
    messages: [
      { role: 'user', content: '同学们好，今天我们学习勾股定理。直角三角形两直角边 a、b，斜边 c，a 的平方加 b 的平方等于 c 的平方。', timestamp: now - 600000 },
      { role: 'assistant', content: '老师，那如果只知道两条边的长度，一定能求出第三条边吗？', studentId: 's03', studentName: '李思远', timestamp: now - 540000 },
      { role: 'user', content: '好问题！只要知道任意两边，且是直角三角形，就能求第三边。我们用赵爽弦图验证：四个直角三角形拼成大正方形，面积关系正好得到这个结论。', timestamp: now - 480000 },
      { role: 'assistant', content: '我试着算一下：如果 a=3，b=4，那么 c 就等于 5 对吗？', studentId: 's01', studentName: '王雨荷', timestamp: now - 420000 },
      { role: 'user', content: '完全正确！3²+4²=9+16=25=5²。下面发一道题检验大家掌握情况。', timestamp: now - 360000 },
      { role: 'assistant', content: '解得 x=2 或 x=3，因为 2+3=5、2×3=6，正好符合。', studentId: 's05', studentName: '陈嘉怡', timestamp: now - 300000 },
      { role: 'assistant', content: '老师我想追问一下，如果三角形不是直角三角形，a²+b² 还等于 c² 吗？', studentId: 's07', studentName: '张可馨', timestamp: now - 240000 },
    ],
    startTime: now - 660000,
    lesson: MATH_LESSON,
    keyPoints: ['勾股定理内容与符号语言', '赵爽弦图验证', '勾股定理的简单应用'],
    exercises: [
      {
        id: 'ex1',
        text: '解方程：x² − 5x + 6 = 0，并结合勾股定理说明两个根的意义。',
        source: 'image' as const,
        purpose: '检验学生对一元二次方程的求解能力，同时巩固勾股数 2、3 的敏感度',
        sentAt: now - 330000,
      },
    ],
  };
  const endRes = await postJson('/api/end-class', cookie, endClassBody);
  const endEvents = parseSse(endRes.body);
  const doneEvent = endEvents.find((e) => e.type === 'done');
  const savedEvent = endEvents.find((e) => e.type === 'saved');
  const reportHtml = typeof doneEvent?.html === 'string' ? doneEvent.html : '';
  check('下课报告接口返回 200', endRes.status === 200, endRes.status !== 200 ? endRes.body.slice(0, 120) : undefined);
  check('SSE 含 done 事件（完整报告）', Boolean(doneEvent), `事件数 ${endEvents.length}`);
  check('报告含基本信息章节', /课堂(信息|概括)|基本信息/.test(reportHtml));
  check('报告含知识点覆盖与遗漏', /知识点覆盖与遗漏/.test(reportHtml));
  check('报告含育人目标落实', /育人目标/.test(reportHtml));
  check('报告含选题分析（选题用意匹配）', /选题分析/.test(reportHtml));
  check('报告注入可视化图表（KPI/雷达/折线 SVG）', /<svg/.test(reportHtml) && /雷达|五维|活跃度|参与度/.test(reportHtml), `SVG 数 ${(reportHtml.match(/<svg/g) ?? []).length}`);
  check('学生身份触发落库 saved 事件', Boolean(savedEvent), JSON.stringify(savedEvent ?? {}).slice(0, 80));

  console.log('\n步骤 7：验证落库');
  // end-class 落库的 textbook_excerpt 是 body.textbook 原文，按 user_id 查最新一条
  const { data: rows } = await admin
    .from('practice_sessions')
    .select('id, analysis, report_html, subject_name, participating_students, student_message_count')
    .eq('user_id', student.id)
    .order('created_at', { ascending: false })
    .limit(1);
  const row = rows?.[0];
  check('practice_sessions 已写入记录', Boolean(row), `${rows?.length ?? 0} 条`);
  check('结构化学情分析已生成', Boolean(row?.analysis), row?.analysis ? 'analysis 非空' : 'analysis 为空');
  check('报告 HTML 已入库', Boolean(row?.report_html && row.report_html.length > 1000));
  check('库内报告同样带图表', Boolean(row?.report_html && /<svg/.test(row.report_html)));

  // ---------- 清理 ----------
  console.log('\n步骤 8：清理测试数据');
  await admin.from('practice_sessions').delete().eq('user_id', student.id);
  await admin.auth.admin.deleteUser(student.id);
  console.log('已清理练习记录与测试账号');

  console.log(`\n=== 完成：${failures === 0 ? '全部通过' : `${failures} 项失败`} ===\n`);
  process.exit(failures === 0 ? 0 : 1);
}

function replyOf(event: Record<string, unknown> | undefined): string {
  if (!event) return '';
  const name = typeof event.studentName === 'string' ? event.studentName : String(event.studentId ?? '');
  const content = typeof event.content === 'string' ? event.content : '';
  return `${name}: ${content.slice(0, 40)}`;
}

main().catch((error) => {
  console.error('测试脚本异常:', error);
  process.exit(1);
});
