/**
 * 英语学科学生回复语言验证（一次性脚本，测试后自动清理账号）。
 *
 * 验证：上英语课时学生能听懂英文并用英文回答；上语文课时仍是中文回答。
 * 运行：pnpm tsx scripts/e2e-chat-language-test.ts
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
const TEST_TAG = `e2e-chat-${Date.now()}`;

let failures = 0;
function check(name: string, condition: boolean, detail?: string): void {
  const mark = condition ? 'PASS' : 'FAIL';
  if (!condition) failures += 1;
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

interface SpeechReply {
  type: string;
  content?: string;
  studentName?: string;
}

/** 收集 SSE 流中的学生回复 */
async function callChat(
  cookie: string,
  body: Record<string, unknown>,
): Promise<SpeechReply[]> {
  const response = await fetch(`${BASE_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
  if (!response.ok || !response.body) {
    throw new Error(`chat 接口 ${response.status}: ${await response.text()}`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let raw = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
  }
  const replies: SpeechReply[] = [];
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
    try {
      replies.push(JSON.parse(line.slice(6)));
    } catch {
      /* 忽略非完整行 */
    }
  }
  return replies;
}

const CJK = /[\u4e00-\u9fff]/;
const LATIN = /[a-zA-Z]/;

async function main(): Promise<void> {
  loadEnv();
  const admin = getSupabaseAdminClient();

  // 1. 创建测试学生账号并登录
  const email = `${TEST_TAG}@e2e-test.local`;
  const password = `E2e-${TEST_TAG}-Pass!`;
  const { data: created, error: createErr } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: {
      app_role: 'student',
      provider: 'chaoxing',
      chaoxing: {
        uid: `e2e-${TEST_TAG}`,
        name: '语言测试学生',
        displayName: '语言测试学生',
        fid: '1385',
        orgName: '昆明文理学院',
        role: [{ roleId: 'student', roleName: '学生' }],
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
    // 2. 英语课：老师用英文提问，学生应听懂并用英文回答
    console.log('\n--- 场景1：英语课，老师英文提问 ---');
    const englishReplies = await callChat(cookie, {
      message: 'Hello boys and girls! Look at the picture. What animal is it?',
      subject: '英语',
      textbook: 'Unit 3 At the zoo — 词汇: elephant, giraffe, monkey, panda',
      teachingStyle: '英语课，鼓励大胆开口说英语',
      history: [],
    });
    const speeches = englishReplies.filter((r) => r.type === 'student_reply' && r.content);
    check('英语课返回学生回复', speeches.length >= 2, `收到 ${speeches.length} 条`);
    for (const s of speeches) {
      const hasLatin = LATIN.test(s.content ?? '');
      const hasCjk = CJK.test(s.content ?? '');
      check(
        `学生 ${s.studentName} 用英文回答`,
        hasLatin && !hasCjk,
        `"${s.content}"`,
      );
    }

    // 3. 英语课：老师用中文提问，学生仍应用英文回答
    console.log('\n--- 场景2：英语课，老师中文提问 ---');
    const mixedReplies = await callChat(cookie, {
      message: '谁能用英语说说大象是什么样的？',
      subject: '英语',
      textbook: 'Unit 3 At the zoo — 词汇: elephant, giraffe, monkey, panda',
      teachingStyle: '英语课，鼓励大胆开口说英语',
      history: [],
    });
    const mixedSpeeches = mixedReplies.filter((r) => r.type === 'student_reply' && r.content);
    for (const s of mixedSpeeches.slice(0, 2)) {
      check(
        `学生 ${s.studentName}（中文提问下）仍用英文回答`,
        LATIN.test(s.content ?? '') && !CJK.test(s.content ?? ''),
        `"${s.content}"`,
      );
    }

    // 4. 语文课（对照）：学生仍用中文回答
    console.log('\n--- 场景3：语文课（对照组） ---');
    const chineseReplies = await callChat(cookie, {
      message: '同学们，谁能说说这首诗写了什么景色？',
      subject: '语文',
      textbook: '《静夜思》李白：床前明月光，疑是地上霜。',
      teachingStyle: '语文课，引导学生感受文本',
      history: [],
    });
    const chineseSpeeches = chineseReplies.filter((r) => r.type === 'student_reply' && r.content);
    check('语文课返回学生回复', chineseSpeeches.length >= 2, `收到 ${chineseSpeeches.length} 条`);
    for (const s of chineseSpeeches.slice(0, 2)) {
      check(
        `学生 ${s.studentName} 用中文回答（不受英语规则影响）`,
        CJK.test(s.content ?? ''),
        `"${s.content}"`,
      );
    }
  } finally {
    // 5. 清理测试账号
    await admin.auth.admin.deleteUser(created.user.id);
    console.log('\n测试账号已清理');
  }

  console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('E2E 失败:', err);
  process.exit(1);
});
