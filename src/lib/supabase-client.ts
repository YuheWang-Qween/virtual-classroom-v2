import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { execSync } from 'child_process';
import { getReportBuffer, createWrappedFetch } from 'coze-coding-dev-sdk';

let envLoaded = false;
let workloadIdentityMissing = false;

interface SupabaseCredentials {
  url: string;
  anonKey: string;
}

function hasValidSupabaseEnv(): boolean {
  const url = process.env.COZE_SUPABASE_URL?.trim();
  const anonKey = process.env.COZE_SUPABASE_ANON_KEY?.trim();
  return Boolean(
    url &&
    anonKey &&
    url !== 'your-supabase-url' &&
    anonKey !== 'your-anon-key',
  );
}

function loadEnv(): void {
  if (envLoaded || hasValidSupabaseEnv()) {
    return;
  }

  try {
    try {
      // dotenv 为可选依赖，同步上下文下用 require 懒加载；未安装则走下方 fallback
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const dotenv = require('dotenv') as { config: (opts?: { path?: string; quiet?: boolean }) => void };
      dotenv.config({ path: '.env.local', quiet: true });
      dotenv.config({ path: '.env', quiet: true });
      if (hasValidSupabaseEnv()) {
        envLoaded = true;
        return;
      }
    } catch {
      // dotenv not available
    }

    if (
      workloadIdentityMissing ||
      (process.env.LOCAL_DEV_AUTH === 'true' &&
        process.env.NODE_ENV !== 'production' &&
        process.env.COZE_PROJECT_ENV !== 'PROD')
    ) {
      return;
    }

    const pythonCode = `
import os
import sys
try:
    from coze_workload_identity import Client
except ImportError:
    print("# NO_WORKLOAD_IDENTITY")
    sys.exit(0)
try:
    client = Client()
    env_vars = client.get_project_env_vars()
    client.close()
    for env_var in env_vars:
        print(f"{env_var.key}={env_var.value}")
except Exception as e:
    print(f"# Error: {e}", file=sys.stderr)
`;

    const output = execSync(`python3 -c '${pythonCode.replace(/'/g, "'\"'\"'")}'`, {
      encoding: 'utf-8',
      timeout: 15000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines = output.trim().split('\n');
    if (lines.some((line) => line.trim() === '# NO_WORKLOAD_IDENTITY')) {
      workloadIdentityMissing = true;
      return;
    }
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      const eqIndex = line.indexOf('=');
      if (eqIndex > 0) {
        const key = line.substring(0, eqIndex);
        let value = line.substring(eqIndex + 1);
        if ((value.startsWith("'") && value.endsWith("'")) ||
            (value.startsWith('"') && value.endsWith('"'))) {
          value = value.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = value;
        }
      }
    }

    // 只有凭据确实就位才缓存成功；否则保持未加载状态，下次调用自动重试 fallback
    // （修复：Python 脚本静默失败时（如网络抖动/超时输出为空），原实现仍会置
    //   envLoaded = true 导致凭据在进程生命周期内永远缺失，登录回调因此 500）
    if (hasValidSupabaseEnv()) {
      envLoaded = true;
    }
  } catch {
    // 静默失败：不缓存状态，允许下次调用重试
  }
}

function getSupabaseCredentials(): SupabaseCredentials {
  loadEnv();

  const url = process.env.COZE_SUPABASE_URL;
  const anonKey = process.env.COZE_SUPABASE_ANON_KEY;

  if (!url) {
    throw new Error('COZE_SUPABASE_URL is not set');
  }
  if (!anonKey) {
    throw new Error('COZE_SUPABASE_ANON_KEY is not set');
  }

  return { url, anonKey };
}

function getSupabaseServiceRoleKey(): string | undefined {
  loadEnv();
  return process.env.COZE_SUPABASE_SERVICE_ROLE_KEY;
}

function createSupabaseClient(key: string, token?: string): SupabaseClient {
  const { url } = getSupabaseCredentials();
  const globalOptions: { headers?: Record<string, string>; fetch?: typeof fetch } = {};
  if (token) {
    globalOptions.headers = { Authorization: `Bearer ${token}` };
  }
  try {
    const buffer = getReportBuffer();
    if (buffer) {
      globalOptions.fetch = createWrappedFetch(buffer, 'supabase');
    }
  } catch {
    // Silent — reporting setup failure should not block client creation
  }

  return createClient(url, key, {
    global: globalOptions,
    db: {
      timeout: 60000,
    },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function getSupabaseAdminClient(): SupabaseClient {
  const serviceRoleKey = getSupabaseServiceRoleKey();
  if (!serviceRoleKey) {
    throw new Error('COZE_SUPABASE_SERVICE_ROLE_KEY is not set');
  }
  return createSupabaseClient(serviceRoleKey);
}

function isSupabaseConfigured(): boolean {
  loadEnv();
  return hasValidSupabaseEnv();
}

export {
  loadEnv,
  isSupabaseConfigured,
  getSupabaseCredentials,
  getSupabaseAdminClient,
};
