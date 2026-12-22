import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useSession } from '../../src/session';
import { colors, IconName } from '../../src/ui';

export default function TabsLayout() {
  const { role } = useSession();
  const family = role === 'student' || role === 'parent';
  // One tab set for everyone; screens the role has no use for are hidden.
  const tab = (name: string, title: string, icon: string, visible = true) => (
    <Tabs.Screen
      name={name}
      options={{
        title,
        href: visible ? undefined : null,
        tabBarIcon: ({ focused, color }) => <Ionicons name={(focused ? icon : `${icon}-outline`) as IconName} size={22} color={color as string} />,
      }}
    />
  );
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted, tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.border } }}>
      {tab('index', 'Home', 'home')}
      {tab('attendance', 'Attendance', 'calendar', family)}
      {tab('fees', 'Fees', 'wallet', family)}
      {tab('academics', 'Academics', 'book', family)}
      {tab('classes', 'Classes', 'checkmark-circle', role === 'teacher')}
      {tab('approvals', 'Approvals', 'document-text', role === 'admin')}
      {tab('inbox', 'Inbox', 'notifications')}
    </Tabs>
  );
}
