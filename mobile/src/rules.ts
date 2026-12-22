// Same semantics as the server's hasPermission; the server still enforces every write.
export function can(permissions: string[], required: string): boolean {
  if (permissions.includes('*') || permissions.includes(required)) return true;
  return permissions.includes(`${required.split('.')[0]}.*`);
}

export type RoleGroup = 'student' | 'parent' | 'teacher' | 'admin';

export function roleGroup(role: string): RoleGroup | null {
  if (role === 'student' || role === 'parent' || role === 'teacher') return role;
  return ['super_admin', 'school_admin', 'campus_admin', 'principal', 'accountant'].includes(role) ? 'admin' : null;
}

export function versionLessThan(current: string, minimum: string): boolean {
  const a = current.split('.').map(Number);
  const b = minimum.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}
