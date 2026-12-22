import { Tabs } from 'expo-router';
import { Text } from 'react-native';
import { useSession } from '../../src/session';
import { colors } from '../../src/ui';

export default function TabsLayout() {
  const { role } = useSession();
  const family = role === 'student' || role === 'parent';
  // One tab set for everyone; screens the role has no use for are hidden.
  const tab = (name: string, title: string, icon: string, visible = true) => (
    <Tabs.Screen
      name={name}
      options={{ title, href: visible ? undefined : null, tabBarIcon: () => <Text style={{ fontSize: 18 }} importantForAccessibility="no">{icon}</Text> }}
    />
  );
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.primary }}>
      {tab('index', 'Home', '🏠')}
      {tab('attendance', 'Attendance', '🗓️', family)}
      {tab('fees', 'Fees', '💳', family)}
      {tab('academics', 'Academics', '📚', family)}
      {tab('classes', 'Classes', '✅', role === 'teacher')}
      {tab('approvals', 'Approvals', '📝', role === 'admin')}
      {tab('inbox', 'Inbox', '🔔')}
    </Tabs>
  );
}
