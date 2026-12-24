// Same semantics as the server's hasPermission; the server still enforces every write.
export function can(permissions: string[], required: string): boolean {
  if (permissions.includes('*') || permissions.includes(required)) return true;
  return permissions.includes(`${required.split('.')[0]}.*`);
}

export type RoleGroup = 'student' | 'parent' | 'teacher' | 'admin' | 'staff';

export function roleGroup(role: string): RoleGroup | null {
  if (role === 'student' || role === 'parent' || role === 'teacher') return role;
  if (['super_admin', 'school_admin', 'campus_admin', 'principal', 'accountant'].includes(role)) return 'admin';
  return ['hr_manager', 'librarian', 'transport_manager'].includes(role) ? 'staff' : null;
}

/** Everyone who works at the school checks in, except the admins who run the system. */
export function checksIn(role: string): boolean {
  const group = roleGroup(role);
  return group !== null && group !== 'student' && group !== 'parent' && !['super_admin', 'school_admin', 'campus_admin'].includes(role);
}

export function versionLessThan(current: string, minimum: string): boolean {
  const a = current.split('.').map(Number);
  const b = minimum.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0);
  }
  return false;
}
