import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { api } from './client';
import { useSession } from './session';
import { Button, styles } from './ui';

/** The role's aggregate feed. For students and parents, `student` is the person being viewed. */
export function usePortal() {
  const { uid, role, campusId, childId } = useSession();
  const path = role === 'parent' ? `/mobile/parent${childId ? `?studentId=${childId}` : ''}` : `/mobile/${role}`;
  const query = useQuery({ queryKey: [uid, 'portal', path, campusId], queryFn: () => api(path, { campusId }) });
  const student = role === 'parent' ? query.data?.selected : role === 'student' ? query.data : undefined;
  return { query, data: query.data, student: student?.student ? student : undefined };
}

export function ChildSwitcher({ items }: { items?: { id: string; fullName: string }[] }) {
  const { childId, setChildId } = useSession();
  if (!items || items.length < 2) return null;
  return (
    <View style={styles.wrap}>
      {items.map((c, i) => (
        <Button key={c.id} kind="chip" title={c.fullName} selected={childId ? childId === c.id : i === 0} onPress={() => setChildId(c.id)} />
      ))}
    </View>
  );
}
