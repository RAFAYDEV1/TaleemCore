import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { View } from 'react-native';
import { ApiError } from './api';
import { api } from './client';
import { useSession } from './session';
import { Button, Card, styles } from './ui';

/** The role's aggregate feed. For students and parents, `student` is the person being viewed. */
export function usePortal() {
  const { uid, role, campusId, childId, setChildId } = useSession();
  const path = role === 'parent' ? `/mobile/parent${childId ? `?studentId=${childId}` : ''}` : `/mobile/${role}`;
  const query = useQuery({ queryKey: [uid, 'portal', path, campusId], queryFn: () => api(path, { campusId }), enabled: role !== 'staff' });
  // The picked child was unlinked from this parent: go back to the first one.
  const denied = query.error instanceof ApiError && query.error.status === 403;
  useEffect(() => {
    if (denied && childId) setChildId(undefined);
  }, [denied, childId, setChildId]);
  const student = role === 'parent' ? query.data?.selected : role === 'student' ? query.data : undefined;
  return { query, data: query.data, student: student?.student ? student : undefined };
}

export function useInbox(category = 'all') {
  const { uid } = useSession();
  return useQuery({ queryKey: [uid, 'inbox', category], queryFn: () => api(`/mobile/notifications?category=${category}`) });
}

/** What every tab header shows: who is signed in. Tapping it opens the profile. */
export function useHeader() {
  return { person: useSession().bootstrap.user.fullName as string };
}

export function ChildSwitcher() {
  const { uid, role, campusId, childId, setChildId } = useSession();
  // The default feed lists the children, and stays cached when another child's feed fails to load.
  const list = useQuery({ queryKey: [uid, 'portal', '/mobile/parent', campusId], queryFn: () => api('/mobile/parent', { campusId }), enabled: role === 'parent' });
  const items: { id: string; fullName: string }[] | undefined = list.data?.children;
  if (!items || items.length < 2) return null;
  return (
    <Card>
      <View style={styles.wrap}>
        {items.map((c, i) => (
          <Button key={c.id} kind="chip" title={c.fullName} selected={childId ? childId === c.id : i === 0} onPress={() => setChildId(c.id)} />
        ))}
      </View>
    </Card>
  );
}
