import { Ionicons } from '@expo/vector-icons';
import type { MaterialTopTabBarProps } from 'expo-router/js-top-tabs';
import { useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, space } from './theme';
import { colors, IconName, Text } from './ui';

export type TabItem = { name: string; title: string; icon: string; badge?: number };

const EDGE = 6;

/** A floating bar whose pill follows the pages: it moves with your finger while you drag between them. */
export function TabBar({ state, position, emitter, navigateToTab, items }: MaterialTopTabBarProps & { items: TabItem[] }) {
  const { bottom } = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const slot = width ? (width - EDGE * 2) / items.length : 0;
  const pages = state.routes.map((_, i) => i);
  // The pill's place for each page, by name, so a hidden route cannot push it out of line.
  const x = position.interpolate({ inputRange: pages, outputRange: state.routes.map((r) => Math.max(0, items.findIndex((t) => t.name === r.name)) * slot) });
  return (
    <View style={{ backgroundColor: colors.bg, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: Math.max(bottom, space.md) }}>
      <View
        accessibilityRole="tablist"
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{ flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.pill, padding: EDGE, elevation: 8, shadowColor: '#1e1b4b', shadowOpacity: 0.14, shadowRadius: 18, shadowOffset: { width: 0, height: 6 } }}
      >
        {slot ? <Animated.View style={{ position: 'absolute', top: EDGE, bottom: EDGE, left: EDGE, width: slot, borderRadius: radius.pill, backgroundColor: colors.primary, transform: [{ translateX: x }] }} /> : null}
        {items.map((item) => {
          const index = state.routes.findIndex((r) => r.name === item.name);
          const route = state.routes[index];
          if (!route) return null;
          const focused = state.index === index;
          // White fades in as the pill arrives and out as it leaves.
          const covered = position.interpolate({ inputRange: pages, outputRange: pages.map((i) => (i === index ? 1 : 0)) });
          const press = () => {
            const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigateToTab(route.key);
          };
          const face = (name: string, color: string) => (
            <>
              <Ionicons name={name as IconName} size={21} color={color} />
              <Text style={{ color, fontSize: 10, fontWeight: '600' }} numberOfLines={1} maxFontSizeMultiplier={1}>{item.title}</Text>
            </>
          );
          return (
            <Pressable
              key={route.key}
              onPress={press}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={item.badge ? `${item.title}, ${item.badge} unread` : item.title}
              style={{ flex: 1, height: 50 }}
            >
              <View style={styles.face}>{face(`${item.icon}-outline`, colors.muted)}</View>
              <Animated.View style={[styles.face, { opacity: covered }]}>{face(item.icon, '#ffffff')}</Animated.View>
              {item.badge ? (
                <View style={{ position: 'absolute', top: 2, left: '55%', minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: '#ffffff', fontSize: 10, fontWeight: '700' }} maxFontSizeMultiplier={1}>{item.badge > 99 ? '99+' : item.badge}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ face: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 2 } });
