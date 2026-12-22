import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { initials, statusTone, Tone } from './format';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export const colors = {
  bg: '#f4f5fb', card: '#fff', text: '#111827', muted: '#5b6474', primary: '#3730a3', primarySoft: '#e8e9fd',
  onPrimary: '#c7d2fe', danger: '#b91c1c', ok: '#047857', warn: '#92400e', border: '#e6e8f1',
};
export const tones: Record<Tone | 'primary', { fg: string; bg: string }> = {
  ok: { fg: colors.ok, bg: '#d9f7ea' },
  danger: { fg: colors.danger, bg: '#fde4e4' },
  warn: { fg: colors.warn, bg: '#fdf0cc' },
  neutral: { fg: colors.muted, bg: '#eef0f5' },
  primary: { fg: colors.primary, bg: colors.primarySoft },
};

export const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: 20, padding: 16, gap: 10, elevation: 1, shadowColor: '#1e1b4b', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  title: { fontSize: 24, fontWeight: '700', color: colors.text },
  section: { fontSize: 17, fontWeight: '700', color: colors.text, marginTop: 8 },
  heading: { fontSize: 16, fontWeight: '600', color: colors.text },
  text: { fontSize: 14, lineHeight: 20, color: colors.text },
  muted: { fontSize: 13, lineHeight: 18, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, fontSize: 15, backgroundColor: '#fbfbfe', color: colors.text },
});

type Query = { isError: boolean; isRefetching: boolean; dataUpdatedAt: number; refetch: () => void; error: Error | null; data?: unknown };

/** A page with the indigo header. The first child overlaps the header's lower edge. */
export function Screen({ title, subtitle, query, header, children }: { title: string; subtitle?: string; query?: Query; header?: ReactNode; children?: ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingBottom: 32 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={query ? <RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} colors={[colors.primary]} progressViewOffset={top} /> : undefined}
    >
      <StatusBar style="light" />
      <View style={{ backgroundColor: colors.primary, paddingTop: top + 16, paddingHorizontal: 20, paddingBottom: 44, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, gap: 4 }}>
        {subtitle ? <Text style={{ color: colors.onPrimary, fontSize: 13 }}>{subtitle}</Text> : null}
        <Text style={{ color: '#fff', fontSize: 26, fontWeight: '700' }} accessibilityRole="header">{title}</Text>
        {header}
      </View>
      <View style={{ paddingHorizontal: 16, marginTop: -28, gap: 12 }}>
        {query?.isError && query.data ? (
          <Card>
            <Text style={[styles.text, { color: colors.danger }]} accessibilityLiveRegion="polite">
              Couldn't refresh. Showing data from {new Date(query.dataUpdatedAt).toLocaleString()}.
            </Text>
          </Card>
        ) : null}
        {query?.isError && !query.data ? <Empty icon="cloud-offline-outline" text={query.error?.message ?? 'Unable to load.'} /> : null}
        {/* Always rendered: the child switcher and Sign out are how you get out of a failed load. */}
        {children}
      </View>
    </ScrollView>
  );
}

export const Card = ({ title, right, children }: { title?: string; right?: ReactNode; children?: ReactNode }) => (
  <View style={styles.card}>
    {title || right ? (
      <View style={styles.row}>
        <Text style={[styles.heading, { flex: 1 }]}>{title}</Text>
        {right}
      </View>
    ) : null}
    {children}
  </View>
);

export const Line = ({ left, right, tone }: { left: string; right?: string | number; tone?: 'danger' | 'ok' }) => (
  <View style={styles.row}>
    <Text style={[styles.text, { flex: 1 }]}>{left}</Text>
    {right !== undefined ? <Text style={[styles.text, { fontWeight: '600' }, tone && { color: colors[tone] }]}>{right}</Text> : null}
  </View>
);

export const Badge = ({ status, tone = statusTone(status) }: { status: string; tone?: Tone | 'primary' }) => (
  <View style={{ backgroundColor: tones[tone].bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
    <Text style={{ color: tones[tone].fg, fontSize: 12, fontWeight: '600', textTransform: 'capitalize' }}>{status}</Text>
  </View>
);

export const IconBubble = ({ icon, tone = 'primary' }: { icon: IconName; tone?: Tone | 'primary' }) => (
  <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: tones[tone].bg, alignItems: 'center', justifyContent: 'center' }}>
    <Ionicons name={icon} size={20} color={tones[tone].fg} />
  </View>
);

export const Avatar = ({ name, size = 48 }: { name: string; size?: number }) => (
  <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    <Text style={{ color: colors.primary, fontWeight: '700', fontSize: size * 0.34 }}>{initials(name)}</Text>
  </View>
);

/** A tile in a two-column grid: wrap several in `styles.wrap`. */
export const Stat = ({ icon, label, value, tone = 'primary', onPress }: { icon: IconName; label: string; value: string | number; tone?: Tone | 'primary'; onPress?: () => void }) => (
  <Pressable
    disabled={!onPress}
    onPress={onPress}
    accessible
    accessibilityRole={onPress ? 'button' : undefined}
    accessibilityLabel={`${label}: ${value}`}
    style={({ pressed }) => [styles.card, { flexGrow: 1, flexBasis: '45%', gap: 6, opacity: pressed ? 0.7 : 1 }]}
  >
    <IconBubble icon={icon} tone={tone} />
    <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text }} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    <Text style={styles.muted}>{label}</Text>
  </Pressable>
);

export function Ring({ percent, tone = 'ok', size = 96 }: { percent: number; tone?: Tone | 'primary'; size?: number }) {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const filled = Math.min(100, Math.max(0, Number(percent) || 0));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityLabel={`${filled} percent`}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.border} strokeWidth={stroke} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={tones[tone].fg} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${length} ${length}`} strokeDashoffset={length * (1 - filled / 100)} />
      </Svg>
      <Text style={{ fontSize: size * 0.22, fontWeight: '700', color: colors.text }}>{filled}%</Text>
    </View>
  );
}

export function Button({ title, onPress, disabled, kind = 'primary', selected, icon, grow }: { title: string; onPress: () => void; disabled?: boolean; kind?: 'primary' | 'danger' | 'soft' | 'plain' | 'chip'; selected?: boolean; icon?: IconName; grow?: boolean }) {
  const filled = kind === 'primary' || kind === 'danger' || selected;
  const color = filled ? '#fff' : colors.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, selected: !!selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: kind === 'chip' ? 44 : 48,
        flexGrow: grow ? 1 : undefined,
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: kind === 'chip' ? 14 : 18,
        borderRadius: kind === 'chip' ? 999 : 14,
        borderWidth: kind === 'chip' ? 1 : 0,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: filled ? (kind === 'danger' ? colors.danger : colors.primary) : kind === 'soft' ? colors.primarySoft : kind === 'chip' ? colors.card : 'transparent',
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      {icon ? <Ionicons name={icon} size={18} color={color} /> : null}
      <Text style={{ fontWeight: '600', color }}>{title}</Text>
    </Pressable>
  );
}

export const Field = ({ label, ...props }: TextInputProps & { label: string }) => (
  <View style={{ gap: 6 }}>
    <Text style={[styles.muted, { fontWeight: '600' }]}>{label}</Text>
    <TextInput style={[styles.input, props.multiline && { minHeight: 96, textAlignVertical: 'top' }]} accessibilityLabel={label} placeholderTextColor={colors.muted} {...props} />
  </View>
);

export const Notice = ({ text, tone = 'primary' }: { text: string; tone?: Tone | 'primary' }) => (
  <View style={{ backgroundColor: tones[tone].bg, borderRadius: 12, padding: 12 }} accessibilityLiveRegion="polite">
    <Text style={[styles.text, { color: tones[tone].fg }]}>{text}</Text>
  </View>
);

export const Empty = ({ text, icon = 'file-tray-outline' }: { text: string; icon?: IconName }) => (
  <View style={[styles.card, { alignItems: 'center', paddingVertical: 28 }]}>
    <IconBubble icon={icon} />
    <Text style={[styles.muted, { textAlign: 'center' }]}>{text}</Text>
  </View>
);

export const Loading = ({ full }: { full?: boolean }) => (
  <View style={full ? styles.center : [styles.card, { alignItems: 'center', paddingVertical: 28 }]}>
    {full ? <StatusBar style="dark" /> : null}
    <ActivityIndicator color={colors.primary} accessibilityLabel="Loading" />
  </View>
);

export const Message = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <View style={styles.center}>
    <StatusBar style="dark" />
    <IconBubble icon="information-circle-outline" />
    <Text style={[styles.title, { textAlign: 'center' }]}>{title}</Text>
    <Text style={[styles.muted, { textAlign: 'center' }]}>{text}</Text>
    {children}
  </View>
);

export const pkr = (value: unknown) => `PKR ${Number(value || 0).toLocaleString()}`;
export const day = (value: unknown) => (value ? String(value).slice(0, 10) : '—');
