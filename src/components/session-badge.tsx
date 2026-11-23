'use client';

import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { SessionUser } from '@/lib/supabase-auth';
import { appRoleLabel } from '@/lib/app-role';

export default function SessionBadge({ user }: { user: SessionUser }) {
  const router = useRouter();
  const [isPending, setIsPending] = useState(false);
  const displayName = user.chaoxing.displayName || user.profile.displayName || '教师';

  const logout = async (): Promise<void> => {
    setIsPending(true);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error(`退出登录失败：${response.status}`);
      router.refresh();
    } catch (error) {
      console.error(error);
      setIsPending(false);
    }
  };

  return (
    <div className="fixed left-3 top-3 z-[90] flex items-center gap-1 rounded-full border border-white/30 bg-stone-900/55 py-1.5 pl-2 pr-2 text-white shadow-lg backdrop-blur-md">
      {user.profile.avatar ? (
        <img
          src={user.profile.avatar}
          alt=""
          referrerPolicy="no-referrer"
          className="size-7 rounded-full bg-white/20 object-cover"
        />
      ) : (
        <span className="flex size-7 items-center justify-center rounded-full bg-amber-700 text-xs font-semibold">
          {displayName.charAt(0)}
        </span>
      )}
      <span className="max-w-28 truncate text-xs font-medium sm:max-w-44">{displayName}</span>
      <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] text-white/80">
        {appRoleLabel(user.appRole)}
      </span>
      <button
        type="button"
        onClick={logout}
        disabled={isPending}
        aria-label="退出登录"
        title="退出登录"
        className="rounded-full p-1.5 text-white/80 transition hover:bg-white/15 hover:text-white disabled:opacity-50"
      >
        <LogOut className="size-3.5" />
      </button>
    </div>
  );
}
