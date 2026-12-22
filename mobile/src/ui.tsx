import { ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';

export const colors = { bg: '#f8fafc', card: '#fff', text: '#0f172a', muted: '#64748b', primary: '#4338ca', danger: '#b91c1c', ok: '#047857', border: '#e2e8f0' };

export const styles = StyleSheet.create({
  screen: { padding: 16, gap: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 6 },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  heading: { fontSize: 16, fontWeight: '600', color: colors.text },
  text: { fontSize: 14, color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, fontSize: 15, backgroundColor: colors.card, color: colors.text },
});

export function Screen({ query, children }: { query?: { isError: boolean; isRefetching: boolean; dataUpdatedAt: number; refetch: () => void; error: Error | null; data?: unknown }; children?: ReactNode }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      refreshControl={query ? <RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} /> : undefined}
    >
      {query?.isError && query.data ? (
        <Text style={{ color: colors.danger }} accessibilityLiveRegion="polite">
          Couldn't refresh. Showing data from {new Date(query.dataUpdatedAt).toLocaleString()}.
        </Text>
      ) : null}
      {query?.isError && !query.data ? <Empty text={query.error?.message ?? 'Unable to load.'} /> : null}
      {/* Always rendered: the child switcher and Sign out are how you get out of a failed load. */}
      {children}
    </ScrollView>
  );
}

export const Card = ({ title, children }: { title?: string; children?: ReactNode }) => (
  <View style={styles.card}>
    {title ? <Text style={styles.heading}>{title}</Text> : null}
    {children}
  </View>
);

export const Line = ({ left, right, tone }: { left: string; right?: string | number; tone?: 'danger' | 'ok' }) => (
  <View style={styles.row}>
    <Text style={[styles.text, { flex: 1 }]}>{left}</Text>
    {right !== undefined ? <Text style={[styles.text, { fontWeight: '600' }, tone && { color: colors[tone] }]}>{right}</Text> : null}
  </View>
);

export function Button({ title, onPress, disabled, kind = 'primary', selected }: { title: string; onPress: () => void; disabled?: boolean; kind?: 'primary' | 'danger' | 'plain' | 'chip'; selected?: boolean }) {
  const filled = kind === 'primary' || kind === 'danger' || selected;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, selected: !!selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: kind === 'chip' ? 1 : 0,
        borderColor: colors.border,
        backgroundColor: filled ? (kind === 'danger' ? colors.danger : colors.primary) : 'transparent',
        opacity: disabled || pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ fontWeight: '600', color: filled ? '#fff' : colors.primary }}>{title}</Text>
    </Pressable>
  );
}

export const Field = ({ label, ...props }: TextInputProps & { label: string }) => (
  <View style={{ gap: 4 }}>
    <Text style={styles.muted}>{label}</Text>
    <TextInput style={styles.input} accessibilityLabel={label} placeholderTextColor={colors.muted} {...props} />
  </View>
);

export const Empty = ({ text }: { text: string }) => <Text style={[styles.muted, { textAlign: 'center', padding: 24 }]}>{text}</Text>;

export const Loading = () => (
  <View style={styles.center}>
    <ActivityIndicator color={colors.primary} accessibilityLabel="Loading" />
  </View>
);

export const Message = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <View style={styles.center}>
    <Text style={styles.title}>{title}</Text>
    <Text style={[styles.muted, { textAlign: 'center' }]}>{text}</Text>
    {children}
  </View>
);

export const pkr = (value: unknown) => `PKR ${Number(value || 0).toLocaleString()}`;
export const day = (value: unknown) => (value ? String(value).slice(0, 10) : '—');
