import { NextRequest, NextResponse } from 'next/server';
import { getRealOrigin } from '@/lib/auth-utils';
import { clearLoginContextCookie, readLoginContext } from '@/lib/chaoxing-login-context';

export async function GET(request: NextRequest) {
  const context = readLoginContext(request);
  const response = NextResponse.redirect(
    new URL(context?.nextPath ?? '/', getRealOrigin(request)),
  );
  clearLoginContextCookie(response, request);
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
