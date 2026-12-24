import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { CheckInCard, LocationPrompt, useMyAttendance } from '../../src/attendance';
import { api } from '../../src/client';
import { formatDate, todayPeriods, weekDays } from '../../src/format';
import { ChildSwitcher, useHeader, usePortal } from '../../src/portal';
import { queryClient } from '../../src/query';
import { useSession } from '../../src/session';
import { Avatar, Button, Card, colors, DayStrip, Empty, Feature, Loading, Notice, pkr, Ring, Screen, Stat, styles, Text, Timeline } from '../../src/ui';

export default function Home() {
  const { role, bootstrap, campusId, setCampusId } = useSession();
  const { query, data, student } = usePortal();
  const header = useHeader();
  const [error, setError] = useState('');
  const attendance = useMyAttendance();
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
    <Screen {...header} query={role === 'staff' ? attendance : query} image={bootstrap.organization?.logoUrl} title={`Hello, ${bootstrap.user.fullName.split(' ')[0]}`} subtitle={bootstrap.organization?.name}>
      <ChildSwitcher />
      {query.isLoading ? <Loading /> : null}
      <LocationPrompt />
      <CheckInCard />
      {student ? <Family student={student} /> : data && family ? <Empty icon="person-outline" title="No student yet" text="No student is linked to this account." /> : null}
      {role === 'teacher' && data ? <Teacher data={data} /> : null}

      {role === 'admin' && data?.kpis ? (
        <>
          <Feature
            label="Needs you today"
            title={data.kpis.pendingApprovalsCount === 1 ? '1 approval' : `${data.kpis.pendingApprovalsCount} approvals`}
            detail={data.kpis.pendingApprovalsCount ? 'Waiting for your decision' : 'Nothing is waiting'}
            icon="checkmark-done-outline"
            onPress={() => router.navigate('/approvals')}
          />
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
  // The homework due soonest that has not been handed in, overdue first.
  const todo = (academics?.assignments ?? [])
    .filter((h: any) => !academics.submissions.some((s: any) => s.assignmentId === h.id))
    .sort((a: any, b: any) => String(a.dueAt).localeCompare(String(b.dueAt)));
  const next = todo[0];
  const done = academics?.assignments?.length ? ((academics.assignments.length - todo.length) / academics.assignments.length) * 100 : null;
  return (
    <>
      <Feature
        label={next ? `Due ${formatDate(next.dueAt)}` : 'Homework'}
        title={next ? next.title : 'All caught up'}
        detail={next ? next.subjectName : 'Nothing is waiting to be handed in.'}
        icon={next ? 'book-outline' : 'happy-outline'}
        progress={done}
        onPress={next ? () => router.push(`/homework/${next.id}`) : undefined}
      />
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
      <Schedule entries={academics?.timetable ?? []} detail={(t) => t.classroomCode} />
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
      <Feature
        label="Today"
        title={periods.length === 1 ? '1 class' : `${periods.length} classes`}
        detail={data.ungradedSubmissionsCount ? `${data.ungradedSubmissionsCount} ${data.ungradedSubmissionsCount === 1 ? 'submission' : 'submissions'} to grade` : 'Nothing waiting to be graded'}
        icon="easel-outline"
        onPress={() => router.navigate('/classes')}
      />
      <Button title="Take attendance" icon="checkmark-circle-outline" onPress={() => router.navigate('/classes')} />
      <Schedule entries={data.timetable} detail={(t) => `${t.className} ${t.sectionName}`} />
    </>
  );
}

function Schedule({ entries, detail }: { entries: any[]; detail: (t: any) => string | undefined }) {
  const [day, setDay] = useState(() => weekDays().today);
  const periods = todayPeriods<any>(entries.map((t) => ({ ...t, dayOfWeek: t.dayOfWeek === day ? new Date().getDay() : -1 })));
  return (
    <>
      <Text style={styles.section} accessibilityRole="header">Class schedule</Text>
      <DayStrip day={day} onChange={setDay} />
      <Timeline periods={periods} detail={detail} />
    </>
  );
}
