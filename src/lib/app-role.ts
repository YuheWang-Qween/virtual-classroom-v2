export const APP_ROLES = ['student', 'teacher'] as const;

export type AppRole = (typeof APP_ROLES)[number];

export function normalizeAppRole(value: unknown): AppRole {
  return value === 'teacher' ? 'teacher' : 'student';
}

export function appRoleLabel(role: AppRole): string {
  return role === 'teacher' ? '教师' : '学生';
}
