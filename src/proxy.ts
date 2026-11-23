import { NextResponse, type NextRequest } from 'next/server';
import { updateSupabaseSession } from '@/lib/supabase-ssr';

export async function proxy(request: NextRequest) {
  try {
    return await updateSupabaseSession(request);
  } catch (error) {
    // 配置缺失时保留页面可访问性，由登录页向管理员展示配置提示。
    console.error('刷新 Supabase 登录态失败:', error);
    return NextResponse.next();
  }
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
