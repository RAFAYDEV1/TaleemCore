import { TopTabs } from 'expo-router/js-top-tabs';
import { View } from 'react-native';
import { Guide } from '../../src/Guide';
import { useInbox } from '../../src/portal';
import { useSession } from '../../src/session';
import { TabBar, TabItem } from '../../src/TabBar';
import { checksIn } from '../../src/rules';

export default function TabsLayout() {
  const { role, bootstrap } = useSession();
  const unread: number | undefined = useInbox().data?.unreadCount;
  const family = role === 'student' || role === 'parent';
  // One tab set for everyone; screens the role has no use for are blocked, so swiping skips them.
  const tabs: (TabItem & { visible: boolean })[] = [
    { name: 'index', title: 'Home', icon: 'home', visible: true },
    { name: 'attendance', title: 'Attendance', icon: 'calendar', visible: family || checksIn(bootstrap.user.effectiveRole) },
    { name: 'fees', title: 'Fees', icon: 'wallet', visible: family },
    { name: 'academics', title: 'Academics', icon: 'book', visible: family },
    { name: 'classes', title: 'Classes', icon: 'checkmark-circle', visible: role === 'teacher' },
    { name: 'approvals', title: 'Approvals', icon: 'document-text', visible: role === 'admin' },
    { name: 'logs', title: 'Logs', icon: 'list', visible: role === 'admin' },
    { name: 'inbox', title: 'Notices', icon: 'notifications', badge: unread, visible: true },
  ];
  return (
    <View style={{ flex: 1 }}>
      <TopTabs tabBarPosition="bottom" screenOptions={{ lazy: true, lazyPreloadDistance: 1 }} tabBar={(props) => <TabBar {...props} items={tabs.filter((t) => t.visible)} />}>
        {tabs.map((t) => (
          <TopTabs.Protected key={t.name} guard={t.visible}>
            <TopTabs.Screen name={t.name} options={{ title: t.title }} />
          </TopTabs.Protected>
        ))}
      </TopTabs>
      <Guide tabs={tabs.filter((t) => t.visible).map((t) => t.name)} />
    </View>
  );
}
