import { isRtl, tr } from './i18n';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useNetInfo } from '@react-native-community/netinfo';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ComponentProps, ComponentRef, createContext, ReactNode, Ref, useContext, useEffect, useRef, useState } from 'react';
import {
  Animated, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, StyleSheet,
  Text as NativeText, TextInput, TextInputProps, TextProps, TextStyle, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';
import { formatDate, formatTime, fromIsoDate, initials, statusTone, toIsoDate, Tone, weekDays } from './format';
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
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: space.lg, gap: space.md },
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
      <ConfirmHost />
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
  return <Notice tone="warn" icon="cloud-offline-outline" text={tr('No internet. Showing what was saved on this phone.')} />;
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
        {query?.isError && query.data ? <Notice tone="danger" text={tr('Could not refresh. Pull down to try again.')} /> : null}
        {query?.isError && !query.data ? (
          <Empty icon="cloud-offline-outline" title={tr('Could not load this')} text={query.error?.message ?? tr('Check your internet.')} action={{ title: tr('Try again'), onPress: query.refetch }} />
        ) : null}
        {/* Always rendered: the child switcher is how you get out of a failed load. */}
        {children}
        {query?.data && query.dataUpdatedAt ? (
          <Text style={[styles.muted, { textAlign: 'center', fontSize: 12 }]}>
            {tr('Updated {when}', { when: `${formatDate(toIsoDate(new Date(query.dataUpdatedAt)))}, ${formatTime(query.dataUpdatedAt)}` })}
          </Text>
        ) : null}
      </Animated.ScrollView>
    </KeyboardAvoidingView>
  );
}

/** A tab page: a plain header with the person on the right. The tab bar is the only navigation. */
export function Screen({ title, subtitle, query, person, image, children }: { title: string; subtitle?: string; query?: Query; person?: string; image?: string; children?: ReactNode }) {
  const { top } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.row, { paddingTop: top + space.md, paddingHorizontal: space.lg, paddingBottom: space.xs }]}>
        <View style={{ flex: 1 }}>
          {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
          <Text style={{ fontSize: 26, fontWeight: '700' }} accessibilityRole="header" maxFontSizeMultiplier={1.4}>{title}</Text>
        </View>
        {person ? (
          <Pressable onPress={() => router.push('/profile')} accessibilityRole="button" accessibilityLabel={tr('Profile and settings')} hitSlop={6}>
            <Avatar name={person} size={48} image={image} />
          </Pressable>
        ) : null}
      </View>
      <Page query={query}>{children}</Page>
    </View>
  );
}

/** The one thing to look at first, with a picture of what it is about. */
export function Feature({ label, title, detail, icon, progress, onPress }: { label: string; title: string; detail?: string; icon: IconName; progress?: number | null; onPress?: () => void }) {
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessible
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={[label, title, detail].filter(Boolean).join(', ')}
      style={({ pressed }) => [styles.card, { flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.muted}>{label}</Text>
        <Text style={{ fontSize: 20, fontWeight: '700' }}>{title}</Text>
        {detail ? <Text style={styles.text}>{detail}</Text> : null}
        {progress != null ? (
          <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.border, marginTop: space.sm }}>
            <View style={{ height: 5, borderRadius: 3, width: `${Math.min(100, Math.max(0, progress))}%`, backgroundColor: colors.primary }} />
          </View>
        ) : null}
      </View>
      <View style={{ width: 72, height: 92, borderRadius: radius.lg, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={38} color={colors.ink} />
      </View>
    </Pressable>
  );
}

/** A soft block in the palette's colour, at the top of a detail page. */
export function Hero({ pill, title, tags, icon }: { pill: string; title: string; tags?: string[]; icon: IconName }) {
  const chip = { backgroundColor: colors.card, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 6 };
  return (
    <View style={{ backgroundColor: colors.primarySoft, borderRadius: radius.lg, padding: space.lg, gap: space.md }}>
      <View style={styles.row}>
        <View style={[chip, { flexShrink: 1 }]}><Text style={{ fontSize: 13, fontWeight: '600' }}>{pill}</Text></View>
        <Ionicons name={icon} size={44} color={colors.ink} />
      </View>
      <Text style={{ fontSize: 24, fontWeight: '700' }}>{title}</Text>
      {tags?.length ? (
        <View style={styles.wrap}>
          {tags.map((t) => <View key={t} style={chip}><Text style={{ fontSize: 12 }}>{t}</Text></View>)}
        </View>
      ) : null}
    </View>
  );
}

/** Monday to Saturday as pills; the picked day is filled. */
export function DayStrip({ day, onChange }: { day: number; onChange: (day: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="tablist">
      {weekDays().days.map((d) => {
        const on = d.day === day;
        return (
          <Pressable
            key={d.day}
            onPress={() => onChange(d.day)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${tr(d.label)} ${d.date}`}
            style={{ flex: 1, minHeight: 64, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.primary : colors.card }}
          >
            <Text style={{ fontSize: 12, color: on ? '#ffffff' : colors.muted }} maxFontSizeMultiplier={1.2}>{tr(d.label)}</Text>
            <Text style={{ fontSize: 16, fontWeight: '700', color: on ? '#ffffff' : colors.text }} maxFontSizeMultiplier={1.2}>{d.date}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A day's periods down a dashed line. The server sends period codes, not clock times. */
export function Timeline({ periods, detail }: { periods: any[]; detail: (t: any) => string | undefined }) {
  if (!periods.length) return <Text style={styles.muted}>{tr('No classes on this day.')}</Text>;
  return (
    <View>
      {periods.map((t) => (
        <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, borderTopWidth: 1, borderColor: colors.border, borderStyle: 'dashed' }}>
          <Text style={{ width: 44, fontSize: 13, fontWeight: '600' }}>{t.periodCode}</Text>
          <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.card, borderRadius: radius.pill, padding: 6, paddingRight: space.lg }}>
            <IconBubble icon="book-outline" size={36} />
            <View style={{ flexShrink: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '600' }}>{t.subjectName}</Text>
              <Text style={[styles.muted, { fontSize: 12 }]}>{detail(t)}</Text>
            </View>
          </View>
        </View>
      ))}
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
    <Text style={{ color: tones[tone].fg, fontSize: 12, fontWeight: '600', textTransform: 'capitalize' }}>{tr(status.toLowerCase().replace(/_/g, ' '))}</Text>
  </View>
);

export const IconBubble = ({ icon, tone = 'primary', size = 40 }: { icon: IconName; tone?: AnyTone; size?: number }) => (
  <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tones[tone].bg, alignItems: 'center', justifyContent: 'center' }}>
    <Ionicons name={icon} size={size / 2} color={tones[tone].fg} />
  </View>
);

export const Avatar = ({ name, size = 48, image }: { name: string; size?: number; image?: string }) => (
  <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', backgroundColor: image ? colors.card : colors.primarySoft, alignItems: 'center', justifyContent: 'center' }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
    {image ? (
      <Animated.Image source={{ uri: image }} style={{ width: size, height: size }} resizeMode="contain" />
    ) : (
      <Text style={{ color: colors.ink, fontWeight: '700', fontSize: size * 0.34 }} maxFontSizeMultiplier={1}>{initials(name)}</Text>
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
    <Ionicons name={isRtl() ? 'chevron-back' : 'chevron-forward'} size={18} color={colors.muted} />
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
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityLabel={percent == null ? tr('No data yet') : tr('{n} percent', { n: filled })}>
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
        borderRadius: radius.pill,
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
          <Pressable onPress={() => setShow(!show)} accessibilityRole="button" accessibilityLabel={show ? tr('Hide password') : tr('Show password')} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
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
          accessibilityLabel={tr('{label}: {date}. Change date', { label, date: formatDate(value) })}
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

type Question = { title: string; text: string; action: string; onPress: () => void; destructive: boolean; icon?: IconName };
let ask: (question: Question) => void = () => {};

/** Asks before an action, in the dialog that ConfirmHost draws. */
export function confirm(title: string, text: string, action: string, onPress: () => void, destructive = false, icon?: IconName) {
  ask({ title, text, action, onPress, destructive, icon });
}

/** Android's own alert ignores the app's design, so the app draws its own. Mounted once, by ToastProvider. */
function ConfirmHost() {
  const [question, setQuestion] = useState<Question | null>(null);
  useEffect(() => {
    ask = setQuestion;
    return () => { ask = () => {}; };
  }, []);
  const close = () => setQuestion(null);
  return (
    <Modal visible={!!question} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl }}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: '#0b0f1499' }]} onPress={close} accessibilityRole="button" accessibilityLabel={tr('Cancel')} />
        {question ? (
          <View style={[styles.card, { alignSelf: 'stretch', maxWidth: 420, padding: space.xl, alignItems: 'center' }]} accessibilityViewIsModal>
            <IconBubble icon={question.icon ?? (question.destructive ? 'alert-circle-outline' : 'help-outline')} tone={question.destructive ? 'danger' : 'primary'} size={64} />
            <Text style={[styles.title, { textAlign: 'center' }]} accessibilityRole="header">{question.title}</Text>
            <Text style={[styles.muted, { textAlign: 'center' }]}>{question.text}</Text>
            <View style={{ flexDirection: 'row', gap: space.sm, alignSelf: 'stretch', marginTop: space.sm }}>
              <View style={{ flex: 1 }}><Button kind="soft" title={tr('Cancel')} onPress={close} /></View>
              <View style={{ flex: 1 }}>
                <Button kind={question.destructive ? 'danger' : 'primary'} title={question.action} onPress={() => { close(); question.onPress(); }} />
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export const Notice = ({ text, tone = 'primary', icon }: { text: string; tone?: AnyTone; icon?: IconName }) => (
  <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', backgroundColor: tones[tone].bg, borderRadius: radius.sm, padding: space.md }} accessibilityLiveRegion="polite">
    {icon ? <Ionicons name={icon} size={18} color={tones[tone].fg} /> : null}
    <Text style={[styles.text, { color: tones[tone].fg, flex: 1 }]}>{tr(text)}</Text>
  </View>
);

export const Empty = ({ text, title, icon = 'file-tray-outline', action }: { text: string; title?: string; icon?: IconName; action?: { title: string; onPress: () => void } }) => (
  <View style={[styles.card, { alignItems: 'center', paddingVertical: space.xl * 1.5 }]}>
    <IconBubble icon={icon} size={64} />
    {title ? <Text style={styles.heading}>{title}</Text> : null}
    <Text style={[styles.muted, { textAlign: 'center' }]}>{tr(text)}</Text>
    {action ? <Button kind="soft" icon="refresh" title={action.title} onPress={action.onPress} /> : null}
  </View>
);

/** A grey shape standing in for something still loading. */
const Bone = ({ w, h, r = h / 2 }: { w: number | `${number}%`; h: number; r?: number }) => (
  <View style={{ width: w, height: h, borderRadius: r, backgroundColor: colors.border }} />
);

function Pulse({ children }: { children: ReactNode }) {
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
  return <Animated.View style={{ opacity, gap: space.md }} accessible accessibilityLabel={tr('Loading')}>{children}</Animated.View>;
}

/** The shape of a list: a round picture and two lines of text. */
const BoneRow = () => (
  <View style={[styles.card, { flexDirection: 'row', alignItems: 'center' }]}>
    <Bone w={44} h={44} />
    <View style={{ flex: 1, gap: space.sm }}>
      <Bone w="55%" h={12} />
      <Bone w="35%" h={10} />
    </View>
  </View>
);

/** What a page shows while it loads: the feature card, then rows. */
export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <Pulse>
      <View style={[styles.card, { flexDirection: 'row', alignItems: 'center' }]}>
        <View style={{ flex: 1, gap: space.md }}>
          <Bone w="40%" h={10} />
          <Bone w="80%" h={18} />
          <Bone w="60%" h={10} />
        </View>
        <Bone w={72} h={92} r={radius.lg} />
      </View>
      {Array.from({ length: rows }, (_, i) => <BoneRow key={i} />)}
    </Pulse>
  );
}

/** Shown while the account loads, laid out like Home so nothing jumps when it arrives. */
export function Splash() {
  const { top, bottom } = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: top + space.md, paddingHorizontal: space.lg, paddingBottom: Math.max(bottom, space.md) }}>
      <StatusBar style="dark" />
      <View style={{ flex: 1, gap: space.md, overflow: 'hidden' }}>
        <Pulse>
          <View style={styles.row}>
            <View style={{ flex: 1, gap: space.sm }}>
              <Bone w="35%" h={10} />
              <Bone w="60%" h={22} />
            </View>
            <Bone w={48} h={48} />
          </View>
        </Pulse>
        <Loading rows={4} />
      </View>
      <View style={{ height: 62, borderRadius: radius.pill, backgroundColor: colors.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' }}>
        {[0, 1, 2, 3].map((i) => <View key={i} style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: colors.card }} />)}
      </View>
    </View>
  );
}

export const Message = ({ title, text, children }: { title: string; text: string; children?: ReactNode }) => (
  <View style={styles.center}>
    <StatusBar style="dark" />
    <IconBubble icon="information-circle-outline" size={64} />
    <Text style={[styles.title, { textAlign: 'center' }]}>{title}</Text>
    <Text style={[styles.muted, { textAlign: 'center' }]}>{tr(text)}</Text>
    {children}
  </View>
);

export const pkr = (value: unknown) => tr('PKR {n}', { n: Number(value || 0).toLocaleString() });
