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
      if (!permission.granted) return setProblem('Allow location for TaleemCore in your phone settings, then try again.');
      const { coords, mocked } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if (await submit(path, { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy, mocked }, method)) toast(done);
    } catch {
      setProblem('Could not find your location. Turn on location and try again.');
    } finally {
      setLocating(false);
    }
  }
  return { busy: busy || locating, error: problem || error, send };
}

const times = (d: Day) =>
  [
    d.checkIn ? `In ${d.checkIn}` : '',
    d.checkOut ? `Out ${d.checkOut}` : '',
    d.lateMinutes ? `${d.lateMinutes} min late` : '',
    d.leftEarly ? 'left early' : '',
    d.missingCheckOut ? 'no check-out' : '',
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
  if (!data.linked) return <Notice tone="warn" text="To check in, ask your school admin to link your account to a staff record." />;
  const today: Day | null = data.today;
  const checkedIn = !!today?.checkIn;
  const out = !!today?.checkOut;
  return (
    <Card title="My attendance" right={today ? <StatusBadge status={today.status} /> : null}>
      <Text style={styles.muted}>
        {today && times(today)
          ? times(today)
          : !data.locationSet
            ? 'Your school admin has not set the school location yet.'
            : !data.working
              ? 'No school today.'
              : 'Check in when you are at school.'}
      </Text>
      {data.locationSet && data.working && !checkedIn && (!today || today.status === 'pending' || today.status === 'absent') ? (
        <Button title={busy ? 'Finding you…' : 'Check in'} icon="log-in-outline" disabled={busy} onPress={() => send('/mobile/check-in', 'POST', 'Checked in', toast)} />
      ) : null}
      {data.locationSet && checkedIn && !out ? (
        <Button
          title={busy ? 'Finding you…' : 'Check out'}
          icon="log-out-outline"
          disabled={busy}
          onPress={() => confirm('Check out?', 'You can only check out once a day.', 'Check out', () => void send('/mobile/check-out', 'POST', 'Checked out', toast), false, 'log-out-outline')}
        />
      ) : null}
      {error ? <Notice tone="danger" text={error} /> : null}
    </Card>
  );
}

export function AttendanceHistory({ days }: { days: Day[] }) {
  return (
    <Card title="This month">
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
        <Text style={styles.muted}>Nothing recorded yet.</Text>
      )}
    </Card>
  );
}

const askToSet = (onPress: () => void) =>
  confirm('Set school location?', 'Stand inside the school first. Staff will only be able to check in from around this spot.', 'Set location', onPress, false, 'location-outline');

/** For the school admin, until the location is set: asked once in a dialog, then left as a card. */
export function LocationPrompt() {
  const { uid } = useSession();
  const { data } = useMyAttendance();
  const { busy, error, send } = useLocationSubmit();
  const toast = useToast();
  const needed = !!data?.canSetLocation && !data.locationSet;
  const set = () => void send('/mobile/campus-location', 'PUT', 'School location saved', toast);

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
    <Card title="Set the school location">
      <Text style={styles.muted}>Staff cannot check in until you do. Stand inside the school, then tap the button.</Text>
      <Button title={busy ? 'Finding you…' : 'Set location'} icon="location-outline" disabled={busy} onPress={() => askToSet(set)} />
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
    <Card title="School location">
      <Text style={styles.muted}>Staff check in from around this spot.</Text>
      <Button
        title={busy ? 'Finding you…' : 'Set it to where I am now'}
        kind="soft"
        icon="location-outline"
        disabled={busy}
        onPress={() => askToSet(() => void send('/mobile/campus-location', 'PUT', 'School location saved', toast))}
      />
      {error ? <Notice tone="danger" text={error} /> : null}
    </Card>
  );
}
