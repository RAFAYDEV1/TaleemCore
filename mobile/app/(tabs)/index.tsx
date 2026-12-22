import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { api } from '../../src/client';
import { todayPeriods } from '../../src/format';
import { ChildSwitcher, useHeader, usePortal } from '../../src/portal';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { Avatar, Badge, Button, Card, colors, Empty, Loading, Notice, pkr, Ring, Screen, Stat, styles, Text } from '../../src/ui';

export default function Home() {
  const { role, bootstrap, campusId, setCampusId } = useSession();
  const { query, data, student } = usePortal();
  const header = useHeader();
  const [error, setError] = useState('');
  const family = role === 'student' || role === 'parent';

  async function switchCampus(id: string) {
    setError('');
    try {
      await api('/session/switch-campus', { method: 'POST', body: { campusId: id } });
      setCampusId(id);
      queryClient.invalidateQueries();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <Screen {...header} query={query} image={bootstrap.organization?.logoUrl} title={`Hello, ${bootstrap.user.fullName.split(' ')[0]}`} subtitle={bootstrap.organization?.name}>
      <ChildSwitcher />
      {query.isLoading ? <Loading /> : null}
      {student ? <Family student={student} /> : data && family ? <Empty icon="person-outline" title="No student yet" text="No student is linked to this account." /> : null}
      {role === 'teacher' && data ? <Teacher data={data} /> : null}

      {role === 'admin' && data?.kpis ? (
        <>
          <Card title={data.campus?.name}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <Ring percent={data.kpis.attendanceRate} tone="primary" />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.heading}>Attendance rate</Text>
                <Text style={styles.muted}>{data.kpis.activeStudents} students · {data.kpis.activeTeachers} teachers</Text>
              </View>
            </View>
            {bootstrap.campuses.length > 1 ? (
              <View style={styles.wrap}>
                {bootstrap.campuses.map((c: any) => (
                  <Button key={c.id} kind="chip" title={c.name} selected={(campusId ?? bootstrap.user.activeCampusId) === c.id} onPress={() => switchCampus(c.id)} />
                ))}
              </View>
            ) : null}
          </Card>
          <View style={styles.wrap}>
            {/* null means this role may not see fees */}
            {data.kpis.totalCollected != null ? <Stat icon="cash-outline" tone="ok" label="Collected" value={pkr(data.kpis.totalCollected)} /> : null}
            {data.kpis.outstandingFees != null ? <Stat icon="hourglass-outline" tone="warn" label="Outstanding" value={pkr(data.kpis.outstandingFees)} /> : null}
            {data.kpis.overdueChallansCount != null ? <Stat icon="alert-circle-outline" tone={data.kpis.overdueChallansCount ? 'danger' : 'neutral'} label="Overdue challans" value={data.kpis.overdueChallansCount} /> : null}
            <Stat icon="document-text-outline" label="Pending approvals" value={data.kpis.pendingApprovalsCount} onPress={() => router.navigate('/approvals')} />
          </View>
        </>
      ) : null}

      {error ? <Notice tone="danger" text={error} /> : null}
    </Screen>
  );
}

function Family({ student }: { student: any }) {
  const { student: profile, attendanceSummary: attendance, fees, academics } = student;
  const classLabel = [profile.className, profile.sectionName].filter(Boolean).join(' · ');
  return (
    <>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Avatar name={profile.fullName} />
          <View style={{ flex: 1 }}>
            <Text style={styles.heading}>{profile.fullName}</Text>
            <Text style={styles.muted}>{classLabel}</Text>
          </View>
        </View>
      </Card>
      <View style={styles.wrap}>
        <Stat icon="calendar-outline" tone={attendance.isLowAttendance ? 'danger' : 'ok'} label="Attendance" value={attendance.attendanceRate == null ? '—' : `${attendance.attendanceRate}%`} onPress={() => router.navigate('/attendance')} />
        <Stat icon="wallet-outline" tone={fees.overdueCount ? 'danger' : 'primary'} label="Fees due" value={pkr(fees.pendingBalance)} onPress={() => router.navigate('/fees')} />
      </View>
      <Schedule periods={todayPeriods<any>(academics?.timetable ?? [])} detail={(t) => t.classroomCode} />
      <Card title="Student ID">
        <View style={{ alignItems: 'center', gap: 10 }} accessible accessibilityLabel="Student ID QR code">
          <QRCode value={profile.qrPayload} size={140} color={colors.text} />
          <Text style={styles.muted}>{profile.admissionNumber}</Text>
        </View>
      </Card>
    </>
  );
}

function Teacher({ data }: { data: any }) {
  const periods = todayPeriods<any>(data.timetable);
  return (
    <>
      <View style={styles.wrap}>
        <Stat icon="time-outline" label="Classes today" value={periods.length} />
        <Stat icon="create-outline" tone={data.ungradedSubmissionsCount ? 'warn' : 'ok'} label="To be graded" value={data.ungradedSubmissionsCount ?? 0} onPress={() => router.navigate('/classes')} />
      </View>
      <Button title="Take attendance" icon="checkmark-circle-outline" onPress={() => router.navigate('/classes')} />
      <Schedule periods={periods} detail={(t) => `${t.className} ${t.sectionName}`} />
    </>
  );
}

function Schedule({ periods, detail }: { periods: any[]; detail: (t: any) => string | undefined }) {
  return (
    <Card title="Today">
      {periods.length === 0 ? <Text style={styles.muted}>No classes today.</Text> : null}
      {periods.map((t) => (
        <View key={t.id} style={styles.row}>
          <Badge status={String(t.periodCode)} tone="primary" />
          <Text style={[styles.text, { flex: 1 }]}>{t.subjectName}</Text>
          <Text style={styles.muted}>{detail(t)}</Text>
        </View>
      ))}
    </Card>
  );
}
