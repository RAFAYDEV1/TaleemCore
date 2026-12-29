import { tr } from './i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api } from './client';
import { formatDate } from './format';
import { useSession } from './session';
import { useSubmit } from './submit';
import { Badge, Button, Card, confirm, Notice, styles, Text, useToast } from './ui';

type Day = { date: string; status: string; checkIn: string | null; checkOut: string | null; lateMinutes: number; leftEarly: boolean; missingCheckOut: boolean };

const STATUS: Record<string, [label: string, tone: 'ok' | 'warn' | 'danger' | 'primary' | 'neutral']> = {
  present: ['Present', 'ok'],
  late: ['Late', 'warn'],
  half_day: ['Half day', 'warn'],
  absent: ['Absent', 'danger'],
  leave: ['Leave', 'primary'],
  pending: ['Not checked in', 'neutral'],
};

export function useMyAttendance() {
  const { uid, role, campusId } = useSession();
  return useQuery({
    queryKey: [uid, 'my-attendance', campusId],
    queryFn: () => api('/mobile/my-attendance', { campusId }),
    enabled: role !== 'student' && role !== 'parent',
  });
}

/** Sends where the phone is now; the server decides whether that is at school. */
function useLocationSubmit() {
  const { busy, error, submit } = useSubmit();
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState('');
  async function send(path: string, method: 'POST' | 'PUT', done: string, toast: (text: string) => void) {
    setProblem('');
    setLocating(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) return setProblem(tr('Allow location for TaleemCore in your phone settings, then try again.'));
      const { coords, mocked } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if (await submit(path, { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, mocked }, method)) toast(done);
    } catch {
      setProblem(tr('Could not find your location. Turn on location and try again.'));
    } finally {
      setLocating(false);
    }
  }
  return { busy: busy || locating, error: problem || error, send };
}

const times = (d: Day) =>
  [
    d.checkIn ? tr('In {time}', { time: d.checkIn }) : '',
    d.checkOut ? tr('Out {time}', { time: d.checkOut }) : '',
    d.lateMinutes ? tr('{n} min late', { n: d.lateMinutes }) : '',
    d.leftEarly ? tr('left early') : '',
    d.missingCheckOut ? tr('no check-out') : '',
  ].filter(Boolean).join(' · ');

const StatusBadge = ({ status }: { status: string }) => {
  const [label, tone] = STATUS[status] ?? [status, 'neutral'];
  return <Badge status={label} tone={tone} />;
};

/** Today on Home: the check-in or check-out button. */
export function CheckInCard() {
  const { data } = useMyAttendance();
  const { busy, error, send } = useLocationSubmit();
  const toast = useToast();
  if (!data || data.exempt) return null;
  if (!data.linked) return <Notice tone="warn" text={tr('To check in, ask your school admin to link your account to a staff record.')} />;
  const today: Day | null = data.today;
  const checkedIn = !!today?.checkIn;
  const out = !!today?.checkOut;
  return (
    <Card title={tr('My attendance')} right={today ? <StatusBadge status={today.status} /> : null}>
      <Text style={styles.muted}>
        {today && times(today)
          ? times(today)
          : !data.locationSet
            ? tr('Your school admin has not set the school location yet.')
            : !data.working
              ? tr('No school today.')
              : tr('Check in when you are at school.')}
      </Text>
      {data.locationSet && data.working && !checkedIn && today?.status !== 'leave' ? (
        <Button title={busy ? tr('Finding you…') : tr('Check in')} icon="log-in-outline" disabled={busy} onPress={() => send('/mobile/check-in', 'POST', tr('Checked in'), toast)} />
      ) : null}
      {data.locationSet && checkedIn && !out ? (
        <Button
          title={busy ? tr('Finding you…') : tr('Check out')}
          icon="log-out-outline"
          disabled={busy}
          onPress={() => confirm(tr('Check out?'), tr('You can only check out once a day.'), tr('Check out'), () => void send('/mobile/check-out', 'POST', tr('Checked out'), toast), false, 'log-out-outline')}
        />
      ) : null}
      {error ? <Notice tone="danger" text={error} /> : null}
    </Card>
  );
}

export function AttendanceHistory({ days }: { days: Day[] }) {
  return (
    <Card title={tr('This month')}>
      {days.length ? (
        days.map((d) => (
          <View key={d.date} style={styles.row} accessible>
            <View style={{ flex: 1 }}>
              <Text style={styles.text}>{formatDate(d.date)}</Text>
              {times(d) ? <Text style={styles.muted}>{times(d)}</Text> : null}
            </View>
            <StatusBadge status={d.status} />
          </View>
        ))
      ) : (
        <Text style={styles.muted}>{tr('Nothing saved yet.')}</Text>
      )}
    </Card>
  );
}

const askToSet = (onPress: () => void) =>
  confirm(tr('Set school location?'), tr('First stand inside the school. Staff can check in only from near this spot.'), tr('Set location'), onPress, false, 'location-outline');

/** For the school admin, until the location is set: asked once in a dialog, then left as a card. */
export function LocationPrompt() {
  const { uid } = useSession();
  const { data } = useMyAttendance();
  const { busy, error, send } = useLocationSubmit();
  const toast = useToast();
  const needed = !!data?.canSetLocation && !data.locationSet;
  const set = () => void send('/mobile/campus-location', 'PUT', tr('School location saved'), toast);

  useEffect(() => {
    if (!needed) return;
    const key = `location-asked:${uid}`;
    void AsyncStorage.getItem(key).then((asked) => {
      if (asked) return;
      void AsyncStorage.setItem(key, '1');
      askToSet(set);
    });
  }, [needed, uid]);

  if (!needed) return null;
  return (
    <Card title={tr('Set the school location')}>
      <Text style={styles.muted}>{tr('Staff cannot check in until you do this. Stand inside the school, then tap the button.')}</Text>
      <Button title={busy ? tr('Finding you…') : tr('Set location')} icon="location-outline" disabled={busy} onPress={() => askToSet(set)} />
      {error ? <Notice tone="danger" text={error} /> : null}
    </Card>
  );
}

/** In the profile, to correct a location that was set in the wrong place. */
export function ChangeLocation() {
  const { data } = useMyAttendance();
  const { busy, error, send } = useLocationSubmit();
  const toast = useToast();
  if (!data?.canSetLocation || !data.locationSet) return null;
  return (
    <Card title={tr('School location')}>
      <Text style={styles.muted}>{tr('Staff check in from near this spot.')}</Text>
      <Button
        title={busy ? tr('Finding you…') : tr('Use my current location')}
        kind="soft"
        icon="location-outline"
        disabled={busy}
        onPress={() => askToSet(() => void send('/mobile/campus-location', 'PUT', tr('School location saved'), toast))}
      />
      {error ? <Notice tone="danger" text={error} /> : null}
    </Card>
  );
}
