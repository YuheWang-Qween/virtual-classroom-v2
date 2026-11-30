/** 临时诊断：电子课本 PDF 接口加载速度（跑完手动删除） */
import { createServerClient } from '@supabase/ssr';
import type { Session } from '@supabase/supabase-js';
import { loadEnv, getSupabaseCredentials, getSupabaseAdminClient } from '@/lib/supabase-client';

const BASE_URL = `http://localhost:${process.env.DEPLOY_RUN_PORT || '5000'}`;
const COOKIE_NAME = 'coze-supabase-auth';
loadEnv();

async function buildCookie(admin: ReturnType<typeof getSupabaseAdminClient>): Promise<{ cookie: string; userId: string }> {
  const email = `pdf-diag-${Date.now()}@e2e-test.local`;
  const password = 'Pdf-Diag-Pass!123';
  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    app_metadata: { app_role: 'student', provider: 'chaoxing', chaoxing: { uid: 'diag', name: '诊断', displayName: '诊断', fid: '1385', orgName: '唐山师范学院', role: [{ roleId: 'student', roleName: '学生' }], loginNames: [email] } },
  });
  if (error || !data.user) throw new Error(`createUser: ${JSON.stringify(error ?? data)}`);
  const { url, anonKey } = getSupabaseCredentials();
  const anon = createServerClient(url, anonKey, { cookies: { getAll: () => [], setAll: () => undefined } });
  const { data: loginData, error: loginError } = await anon.auth.signInWithPassword({ email, password });
  if (loginError || !loginData.session) throw new Error(`signIn: ${JSON.stringify(loginError)}`);
  const session: Session = loginData.session;
  let cookieValue = '';
  const client = createServerClient(url, anonKey, {
    cookieEncoding: 'base64url',
    cookieOptions: { name: COOKIE_NAME, path: '/', sameSite: 'lax' },
    cookies: {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      encode: 'tokens-only' as any,
      getAll: () => [],
      setAll: (cookies) => { for (const c of cookies) if (c.name === COOKIE_NAME) cookieValue = c.value; },
    },
  });
  await client.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (!cookieValue) throw new Error('Cookie 构造失败');
  return { cookie: cookieValue, userId: data.user.id };
}

async function probe(label: string, url: string, rawCookie: string, extra: Record<string, string> = {}): Promise<void> {
  const t0 = Date.now();
  const res = await fetch(url, { headers: { Cookie: `${COOKIE_NAME}=${rawCookie}`, ...extra } });
  const ttfb = Date.now() - t0;
  const reader = res.body?.getReader();
  let bytes = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value?.length ?? 0;
    }
  }
  const total = Date.now() - t0;
  console.log(`${label}: status=${res.status} TTFB=${ttfb}ms total=${total}ms size=${(bytes / 1024 / 1024).toFixed(2)}MB`);
  if (label.includes('[头]')) {
    for (const h of ['accept-ranges', 'content-length', 'content-range', 'cache-control', 'content-type']) {
      const v = res.headers.get(h);
      if (v) console.log(`    ${h}: ${v}`);
    }
  }
}

async function main(): Promise<void> {
  const admin = getSupabaseAdminClient();
  const { cookie, userId } = await buildCookie(admin);
  console.log('=== 电子课本加载诊断 ===');
  await probe('[头] j7a 完整  ', `${BASE_URL}/api/textbook/j7a`, cookie);
  await probe('      j8a 完整  ', `${BASE_URL}/api/textbook/j8a`, cookie);
  await probe('      ode4 完整 ', `${BASE_URL}/api/textbook/ode4`, cookie);
  console.log('--- Range（浏览器 PDF 渐进加载模式，首 200KB）---');
  await probe('      j8a 首200K', `${BASE_URL}/api/textbook/j8a`, cookie, { range: 'bytes=0-204799' });
  await probe('      ode4 首200K', `${BASE_URL}/api/textbook/ode4`, cookie, { range: 'bytes=0-204799' });
  await probe('      ode4 中段200K', `${BASE_URL}/api/textbook/ode4`, cookie, { range: 'bytes=10000000-10204799' });
  await admin.auth.admin.deleteUser(userId);
  console.log('=== 诊断完成，测试账号已清理 ===');
}
main().catch((e) => { console.error(e); process.exit(1); });
