import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useNetInfo } from '@react-native-community/netinfo';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle, StatusBar } from 'expo-status-bar';
import { ComponentProps, ComponentRef, createContext, ReactNode, Ref, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  Alert, Animated, KeyboardAvoidingView, Platform, Pressable, RefreshControl, StyleSheet,
  Text as NativeText, TextInput, TextInputProps, TextProps, TextStyle, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { formatDate, formatTime, fromIsoDate, initials, statusTone, toIsoDate, Tone } from './format';
import { colors, fonts, radius, space, tones } from './theme';

export { colors, tones };
export type IconName = ComponentProps<typeof Ionicons>['name'];
type AnyTone = Tone | 'primary';
export type InputRef = ComponentRef<typeof TextInput>;

const WEIGHTS: Record<string, string> = { '500': fonts.medium, '600': fonts.semibold, '700': fonts.bold, bold: fonts.bold };

/** Android ignores fontWeight on a custom font, so the weight picks the font file. */
export function Text({ style, ...props }: TextProps) {
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  return <NativeText maxFontSizeMultiplier={1.6} {...props} style={[{ color: colors.text }, flat, { fontFamily: WEIGHTS[String(flat.fontWeight)] ?? fonts.regular, fontWeight: undefined }]} />;
}

export const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: space.lg, gap: space.md, elevation: 1, shadowColor: '#1e1b4b', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  title: { fontSize: 22, fontWeight: '700' },
  section: { fontSize: 16, fontWeight: '700', marginTop: space.sm },
  heading: { fontSize: 15, fontWeight: '600' },
  text: { fontSize: 14, lineHeight: 21 },
  muted: { fontSize: 13, lineHeight: 19, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: { flex: 1, minHeight: 48, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: 15, fontFamily: fonts.regular, color: colors.text },
  box: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, backgroundColor: colors.field },
});

// ---- Success messages ----

const ToastContext = createContext<(message: string) => void>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState('');
  const { bottom } = useSafeAreaInsets();
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  return (
    <ToastContext.Provider value={setMessage}>
      {children}
      {message ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: space.lg, right: space.lg, bottom: bottom + 96 }}>
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', backgroundColor: '#111827', borderRadius: radius.md, padding: space.lg }} accessibilityLiveRegion="assertive">
            <Ionicons name="checkmark-circle" size={20} color="#6ee7b7" />
            <Text style={{ color: '#ffffff', flex: 1 }}>{message}</Text>
          </View>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

// ---- Page layout ----

export type Query = { isError: boolean; isRefetching: boolean; dataUpdatedAt: number; refetch: () => void; error: Error | null; data?: unknown };

function OfflineBanner() {
  if (useNetInfo().isConnected !== false) return null;
  return <Notice tone="warn" icon="cloud-offline-outline" text="You're offline. Showing what was saved on this phone." />;
}

/** The scrolling body of a page: pull to refresh, offline and error states, and when it was last updated. */
export function Page({ query, onScroll, children }: { query?: Query; onScroll?: ComponentProps<typeof Animated.ScrollView>['onScroll']; children?: ReactNode }) {
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ padding: space.lg, paddingBottom: space.xl * 2, gap: space.md }}
        keyboardShouldPersistTaps="handled"
        refreshControl={query ? <RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} colors={[colors.primary]} /> : undefined}
      >
        <OfflineBanner />
        {query?.isError && query.data ? <Notice tone="danger" text="Couldn't refresh. Pull down to try again." /> : null}
        {query?.isError && !query.data ? (
          <Empty icon="cloud-offline-outline" title="Couldn't load this" text={query.error?.message ?? 'Check your connection.'} action={{ title: 'Try again', onPress: query.refetch }} />
        ) : null}
        {/* Always rendered: the child switcher is how you get out of a failed load. */}
        {children}
        {query?.data && query.dataUpdatedAt ? (
          <Text style={[styles.muted, { textAlign: 'center', fontSize: 12 }]}>
            Updated {formatDate(toIsoDate(new Date(query.dataUpdatedAt)))}, {formatTime(query.dataUpdatedAt)}
          </Text>
        ) : null}
      </Animated.ScrollView>
    </KeyboardAvoidingView>
  );
}

/** A tab page: an indigo header that shrinks as you scroll. The tab bar is the only navigation. */
export function Screen({ title, subtitle, query, person, image, children }: { title: string; subtitle?: string; query?: Query; person?: string; image?: string; children?: ReactNode }) {
  const { top } = useSafeAreaInsets();
  const scroll = useRef(new Animated.Value(0)).current;
  const shrink = (from: number, to: number) => scroll.interpolate({ inputRange: [0, 80], outputRange: [from, to], extrapolate: 'clamp' });
  // Set on focus, not by mounting: tabs stay mounted under the white pages that need dark icons.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light');
      return () => setStatusBarStyle('dark');
    }, []),
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Animated.View style={{ backgroundColor: colors.primary, paddingTop: top + space.sm, paddingHorizontal: space.lg, paddingBottom: shrink(space.xl, space.sm), borderBottomLeftRadius: shrink(24, 0), borderBottomRightRadius: shrink(24, 0) }}>
        <View style={[styles.row, { minHeight: 48 }]}>
          {person ? (
            <Pressable onPress={() => router.push('/profile')} accessibilityRole="button" accessibilityLabel="Profile and settings" hitSlop={6}>
              <Avatar name={person} size={44} image={image} inverted />
            </Pressable>
          ) : null}
          <View style={{ flex: 1 }}>
            {subtitle ? <Text style={{ color: colors.onPrimary, fontSize: 13 }}>{subtitle}</Text> : null}
            <Animated.Text style={{ color: '#ffffff', fontFamily: fonts.bold, fontSize: shrink(24, 18) }} accessibilityRole="header" maxFontSizeMultiplier={1.4}>{title}</Animated.Text>
          </View>
        </View>
      </Animated.View>
      <Page query={query} onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scroll } } }], { useNativeDriver: false })}>{children}</Page>
    </View>
  );
}

// ---- Content ----

export const Card = ({ title, right, children }: { title?: string; right?: ReactNode; children?: ReactNode }) => (
  <View style={styles.card}>
    {title || right ? (
      <View style={styles.row}>
        <Text style={[styles.heading, { flex: 1 }]} accessibilityRole="header">{title}</Text>
        {right}
      </View>
    ) : null}
    {children}
  </View>
);

export const Line = ({ left, right, tone }: { left: string; right?: string | number; tone?: 'danger' | 'ok' }) => (
  <View style={styles.row}>
    <Text style={[styles.text, { flex: 1, color: colors.muted }]}>{left}</Text>
    {right !== undefined ? <Text style={[styles.text, { fontWeight: '600', flexShrink: 1, textAlign: 'right' }, tone && { color: colors[tone] }]}>{right}</Text> : null}
  </View>
);

export const Badge = ({ status, tone = statusTone(status) }: { status: string; tone?: AnyTone }) => (
  <View style={{ backgroundColor: tones[tone].bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
    <Text style={{ color: tones[tone].fg, fontSize: 12, fontWeight: '600', textTransform: 'capitalize' }}>{status}</Text>
  </View>
);

export const IconBubble = ({ icon, tone = 'primary', size = 40 }: { icon: IconName; tone?: AnyTone; size?: number }) => (
  <View style={{ width: size, height: size, borderRadius: radius.sm, backgroundColor: tones[tone].bg, alignItems: 'center', justifyContent: 'center' }}>
    <Ionicons name={icon} size={size / 2} color={tones[tone].fg} />
  </View>
);

export const Avatar = ({ name, size = 48, image, inverted }: { name: string; size?: number; image?: string; inverted?: boolean }) => (
  <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: inverted ? '#ffffff' : colors.primarySoft, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    {image ? (
      <Animated.Image source={{ uri: image }} style={{ width: size, height: size }} resizeMode="contain" />
    ) : (
      <Text style={{ color: colors.primary, fontWeight: '700', fontSize: size * 0.34 }} maxFontSizeMultiplier={1}>{initials(name)}</Text>
    )}
  </View>
);

/** A tappable row in a list, leading to a detail page. */
export const Row = ({ icon, tone, title, detail, right, onPress }: { icon: IconName; tone?: AnyTone; title: string; detail?: string; right?: ReactNode; onPress: () => void }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    android_ripple={{ color: colors.primarySoft }}
    style={({ pressed }) => [styles.row, { minHeight: 56, paddingVertical: space.xs, opacity: pressed ? 0.6 : 1 }]}
  >
    <IconBubble icon={icon} tone={tone} />
    <View style={{ flex: 1 }}>
      <Text style={styles.heading}>{title}</Text>
      {detail ? <Text style={styles.muted}>{detail}</Text> : null}
    </View>
    {right}
    <Ionicons name="chevron-forward" size={18} color={colors.muted} />
  </Pressable>
);

/** A tile in a two-column grid: wrap several in `styles.wrap`. */
export const Stat = ({ icon, label, value, tone = 'primary', onPress }: { icon: IconName; label: string; value: string | number; tone?: AnyTone; onPress?: () => void }) => (
  <Pressable
    disabled={!onPress}
    onPress={onPress}
    accessible
    accessibilityRole={onPress ? 'button' : undefined}
    accessibilityLabel={`${label}: ${value}`}
    style={({ pressed }) => [styles.card, { flexGrow: 1, flexBasis: '45%', gap: space.xs, opacity: pressed ? 0.7 : 1 }]}
  >
    <IconBubble icon={icon} tone={tone} size={36} />
    <Text style={{ fontSize: 18, fontWeight: '700' }}>{value}</Text>
    <Text style={styles.muted}>{label}</Text>
  </Pressable>
);

export function Ring({ percent, tone = 'ok', size = 96 }: { percent: number | null; tone?: AnyTone; size?: number }) {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;
  const filled = Math.min(100, Math.max(0, Number(percent) || 0));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityLabel={percent == null ? 'No data yet' : `${filled} percent`}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.border} strokeWidth={stroke} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={tones[tone].fg} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={`${length} ${length}`} strokeDashoffset={length * (1 - filled / 100)} />
      </Svg>
      <Text style={{ fontSize: size * 0.2, fontWeight: '700' }} maxFontSizeMultiplier={1}>{percent == null ? '—' : `${filled}%`}</Text>
    </View>
  );
}

export function Button({ title, onPress, disabled, kind = 'primary', selected, icon, grow }: { title: string; onPress: () => void; disabled?: boolean; kind?: 'primary' | 'danger' | 'soft' | 'plain' | 'chip'; selected?: boolean; icon?: IconName; grow?: boolean }) {
  const filled = kind === 'primary' || kind === 'danger' || selected;
  const color = filled ? '#ffffff' : colors.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, selected: !!selected }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: filled ? '#ffffff33' : colors.primarySoft }}
      style={({ pressed }) => ({
        minHeight: 48,
        flexGrow: grow ? 1 : undefined,
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: space.sm,
        overflow: 'hidden',
        paddingHorizontal: kind === 'chip' ? 14 : 18,
        borderRadius: kind === 'chip' ? radius.pill : radius.md,
        borderWidth: kind === 'chip' ? 1 : 0,
        borderColor: selected ? colors.primary : colors.border,
        backgroundColor: filled ? (kind === 'danger' ? colors.danger : colors.primary) : kind === 'soft' ? colors.primarySoft : kind === 'chip' ? colors.card : 'transparent',
        opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
      })}
    >
      {icon ? <Ionicons name={icon} size={18} color={color} /> : null}
      <Text style={{ fontWeight: '600', color }}>{title}</Text>
    </Pressable>
  );
}

// ---- Forms ----

/** A labelled input with an inline error. Passwords get a show/hide button. */
export function Field({ label, error, secureTextEntry, inputRef, ...props }: TextInputProps & { label: string; error?: string; inputRef?: Ref<InputRef> }) {
  const [show, setShow] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.muted, { fontWeight: '600' }]}>{label}</Text>
      <View style={[styles.box, !!error && { borderColor: colors.danger }]}>
        <TextInput
          ref={inputRef}
          style={[styles.input, props.multiline && { minHeight: 110, textAlignVertical: 'top' }]}
          accessibilityLabel={label}
          placeholderTextColor={colors.muted}
          secureTextEntry={secureTextEntry && !show}
          returnKeyType={props.onSubmitEditing ? 'next' : undefined}
          submitBehavior={props.onSubmitEditing ? 'submit' : undefined}
          {...props}
        />
        {secureTextEntry ? (
          <Pressable onPress={() => setShow(!show)} accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={[styles.muted, { color: colors.danger }]} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
  );
}

/** `value` is YYYY-MM-DD, as the API expects. */
export function DateField({ label, value, onChange, error }: { label: string; value: string; onChange: (iso: string) => void; error?: string }) {
  const date = fromIsoDate(value);
  const pick = (_: unknown, picked?: Date) => picked && onChange(toIsoDate(picked));
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.muted, { fontWeight: '600' }]}>{label}</Text>
      {Platform.OS === 'ios' ? (
        <DateTimePicker value={date} mode="date" display="compact" onChange={pick} accentColor={colors.primary} />
      ) : (
        <Pressable
          onPress={() => DateTimePickerAndroid.open({ value: date, mode: 'date', onChange: (e, d) => e.type === 'set' && pick(e, d) })}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${formatDate(value)}. Change date`}
          style={[styles.box, { minHeight: 48, paddingHorizontal: space.md, gap: space.sm }, !!error && { borderColor: colors.danger }]}
        >
          <Ionicons name="calendar-outline" size={18} color={colors.primary} />
          <Text style={{ fontSize: 15 }}>{formatDate(value)}</Text>
        </Pressable>
      )}
      {error ? <Text style={[styles.muted, { color: colors.danger }]}>{error}</Text> : null}
    </View>
  );
}

// ---- Feedback ----

/** Asks before an action. Alert does nothing in a browser, so there the action runs at once. */
export function confirm(title: string, text: string, action: string, onPress: () => void, destructive = false) {
  if (Platform.OS === 'web') return onPress();
  Alert.alert(title, text, [{ text: 'Cancel', style: 'cancel' }, { text: action, style: destructive ? 'destructive' : 'default', onPress }]);
}

export const Notice = ({ text, tone = 'primary', icon }: { text: string; tone?: AnyTone; icon?: IconName }) => (
  <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', backgroundColor: tones[tone].bg, borderRadius: radius.sm, padding: space.md }} accessibilityLiveRegion="polite">
    {icon ? <Ionicons name={icon} size={18} color={tones[tone].fg} /> : null}
    <Text style={[styles.text, { color: tones[tone].fg, flex: 1 }]}>{text}</Text>
  </View>
);

export const Empty = ({ text, title, icon = 'file-tray-outline', action }: { text: string; title?: string; icon?: IconName; action?: { title: string; onPress: () => void } }) => (
  <View style={[styles.card, { alignItems: 'center', paddingVertical: space.xl * 1.5 }]}>
    <IconBubble icon={icon} size={64} />
    {title ? <Text style={styles.heading}>{title}</Text> : null}
    <Text style={[styles.muted, { textAlign: 'center' }]}>{text}</Text>
    {action ? <Button kind="soft" icon="refresh" title={action.title} onPress={action.onPress} /> : null}
  </View>
);

/** Grey placeholder cards that pulse while a page loads. */
export function Loading({ cards = 3 }: { cards?: number }) {
  const opacity = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(opacity, { toValue: 0.5, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, [opacity]);
  const bar = (width: `${number}%`) => <View style={{ width, height: 12, borderRadius: 6, backgroundColor: colors.border }} />;
  return (
    <Animated.View style={{ opacity, gap: space.md }} accessible accessibilityLabel="Loading">
      {Array.from({ length: cards }, (_, i) => (
        <View key={i} style={styles.card}>
          {bar('45%')}
          {bar('90%')}
          {bar('70%')}
        </View>
      ))}
    </Animated.View>
  );
}

export const Splash = () => (
  <View style={styles.center}>
    <StatusBar style="dark" />
    <View style={{ alignSelf: 'stretch' }}>
      <Loading />
    </View>
  </View>
);

export const Message = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <View style={styles.center}>
    <StatusBar style="dark" />
    <IconBubble icon="information-circle-outline" size={64} />
    <Text style={[styles.title, { textAlign: 'center' }]}>{title}</Text>
    <Text style={[styles.muted, { textAlign: 'center' }]}>{text}</Text>
    {children}
  </View>
);

export const pkr = (value: unknown) => `PKR ${Number(value || 0).toLocaleString()}`;
