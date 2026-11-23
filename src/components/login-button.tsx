'use client';

import { GraduationCap, KeyRound, LogIn, Presentation } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { ChaoxingLoginOptions } from '@/lib/chaoxing-client';
import type { AppRole } from '@/lib/app-role';

function formatInstitution({ fid, name }: { fid: string; name: string }): string {
  return name === fid ? fid : `${name}（${fid}）`;
}

function readStringField(value: unknown, key: string): string {
  if (typeof value !== 'object' || value === null) return '';
  const field = (value as Record<string, unknown>)[key];
  return typeof field === 'string' ? field : '';
}

export default function LoginButton({
  configured,
  institutions,
  loginBase,
}: ChaoxingLoginOptions) {
  const [fid, setFid] = useState('');
  const [teacherPanelOpen, setTeacherPanelOpen] = useState(false);
  const [teacherCode, setTeacherCode] = useState('');
  const [pendingRole, setPendingRole] = useState<AppRole | null>(null);
  const [teacherError, setTeacherError] = useState('');

  const needsInstitution = institutions.length > 0 && !fid;
  const isPending = pendingRole !== null;

  // 登录上下文 Cookie 必须种在超星回调域名（注册域名）上。当前浏览域名和注册域名
  // 不一致时（平台预览入口等），相对路径发起会把 Cookie 种错域名，回调必丢。
  // 因此统一跳到 loginBase 上的 GET 发起端，由浏览器导航完成域名对齐。
  const buildLoginHref = (extra: Record<string, string>): string => {
    const params = new URLSearchParams(extra);
    const here = window.location.pathname + window.location.search;
    if (here && here !== '/') params.set('next', here);
    const query = params.toString();
    const path = `/api/auth/chaoxing${query ? `?${query}` : ''}`;
    return loginBase ? `${loginBase}${path}` : path;
  };

  const studentLogin = (): void => {
    setPendingRole('student');
    window.location.assign(buildLoginHref(fid ? { fid } : {}));
  };

  const teacherLogin = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!teacherCode.trim() || needsInstitution || isPending) return;

    setPendingRole('teacher');
    setTeacherError('');
    try {
      const here = window.location.pathname + window.location.search;
      const response = await fetch('/api/auth/teacher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: teacherCode,
          fid: fid || undefined,
          next: here && here !== '/' ? here : undefined,
        }),
      });
      const data: unknown = await response.json();
      const authorizationUrl = readStringField(data, 'authorizationUrl');
      if (!response.ok || !authorizationUrl) {
        throw new Error(readStringField(data, 'error') || '教师登录暂时不可用');
      }
      window.location.assign(authorizationUrl);
    } catch (error) {
      setPendingRole(null);
      setTeacherError(error instanceof Error ? error.message : '教师登录暂时不可用');
    }
  };

  if (!configured) {
    return (
      <div className="flex flex-col items-center gap-2">
        <Button disabled className="h-11 px-6">
          <LogIn className="size-4" />
          超星登录不可用
        </Button>
        <p className="text-sm text-stone-600">登录服务尚未配置，请联系管理员</p>
      </div>
    );
  }

  return (
    <div className="flex w-full max-w-sm flex-col gap-4 text-left">
      {institutions.length > 0 && (
        <div className="space-y-1.5">
          <label className="pl-1 text-xs font-medium text-stone-600">所属机构</label>
          <Select
            value={fid}
            onValueChange={(value) => {
              setFid(value);
              setTeacherError('');
            }}
            disabled={isPending}
          >
            <SelectTrigger className="h-11 w-full border-stone-200 bg-white text-stone-800">
              <SelectValue placeholder="请选择所属机构" />
            </SelectTrigger>
            <SelectContent>
              {institutions.map((institution) => (
                <SelectItem key={institution.fid} value={institution.fid}>
                  {formatInstitution(institution)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white/95 shadow-sm">
        <div className="flex items-center gap-3 p-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-sky-50 text-sky-600">
            <GraduationCap className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-stone-800">学生登录</p>
            <p className="text-xs leading-5 text-stone-500">使用超星账号直接登录</p>
          </div>
          <Button
            type="button"
            size="sm"
            className="bg-sky-700 text-white hover:bg-sky-800"
            disabled={isPending || needsInstitution}
            onClick={studentLogin}
          >
            {pendingRole === 'student' ? '正在跳转...' : '进入'}
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white/95 shadow-sm">
        <div className="flex items-center gap-3 p-4">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600">
            <Presentation className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-stone-800">教师登录</p>
            <p className="text-xs leading-5 text-stone-500">验证教师口令后登录超星</p>
          </div>
          <Button
            type="button"
            size="sm"
            className="bg-amber-700 text-white hover:bg-amber-800"
            disabled={isPending || needsInstitution}
            aria-expanded={teacherPanelOpen}
            onClick={() => {
              setTeacherPanelOpen((open) => !open);
              setTeacherError('');
            }}
          >
            {teacherPanelOpen ? '收起' : '验证'}
          </Button>
        </div>

        {teacherPanelOpen && (
          <form
            onSubmit={teacherLogin}
            className="border-t border-stone-100 bg-stone-50/80 p-4"
          >
            <label htmlFor="teacher-code" className="mb-2 block text-xs font-medium text-stone-600">
              教师口令
            </label>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-stone-400" />
                <Input
                  id="teacher-code"
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  autoFocus
                  value={teacherCode}
                  onChange={(event) => {
                    setTeacherCode(event.target.value);
                    setTeacherError('');
                  }}
                  placeholder="请输入口令"
                  disabled={isPending}
                  className="h-10 border-stone-200 bg-white pl-9 text-stone-900 placeholder:text-stone-400"
                />
              </div>
              <Button
                type="submit"
                className="h-10 bg-amber-700 text-white hover:bg-amber-800"
                disabled={!teacherCode.trim() || isPending}
              >
                {pendingRole === 'teacher' ? '验证中...' : '进入超星'}
              </Button>
            </div>
            <p
              aria-live="polite"
              className={`mt-2 min-h-5 text-xs ${teacherError ? 'text-red-600' : 'text-stone-500'}`}
            >
              {teacherError || '口令验证通过后将跳转至超星授权。'}
            </p>
          </form>
        )}
      </div>

      {needsInstitution && (
        <p className="text-center text-xs text-stone-600">请先选择所属机构</p>
      )}
    </div>
  );
}
