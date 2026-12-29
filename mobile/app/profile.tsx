import { tr } from '../src/i18n';
import { LanguageSwitch } from '../src/language';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { sendPasswordResetEmail } from 'firebase/auth';
import { useState } from 'react';
import { View } from 'react-native';
import { ChangeLocation } from '../src/attendance';
import { signOut } from '../src/client';
import { auth } from '../src/firebase';
import { formatDate } from '../src/format';
import { replayGuide } from '../src/Guide';
import { ChildSwitcher, usePortal } from '../src/portal';
import { useSession } from '../src/session';
import { Avatar, Badge, Button, Card, colors, confirm, IconName, Notice, Page, styles, Text, useToast } from '../src/ui';

type Detail = [icon: IconName, label: string, value: unknown];

function Details({ title, rows }: { title: string; rows: Detail[] }) {
  const filled = rows.filter(([, , value]) => value);
  if (!filled.length) return null;
  return (
    <Card title={title}>
      {filled.map(([icon, label, value]) => (
        <View key={label} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }} accessible>
          <Ionicons name={icon} size={20} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={styles.muted}>{label}</Text>
            <Text style={styles.text}>{String(value)}</Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

const words = (value: unknown) => (value ? tr(String(value).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())) : undefined);
const date = (value: unknown) => (value ? formatDate(value) : undefined);

export default function Profile() {
  const { bootstrap, campusId, uid } = useSession();
  const { user, organization, campuses } = bootstrap;
  const campus = campuses.find((c: any) => c.id === (campusId ?? user.activeCampusId));
  const { data, student } = usePortal();
  const child = student?.student;
  const teacher = data?.teacher;
  const toast = useToast();
  const [error, setError] = useState('');

  async function resetPassword() {
    setError('');
    try {
      await sendPasswordResetEmail(auth, user.email);
      toast(tr('Check your email for the password link'));
    } catch {
      setError(tr('Could not send the email. Check your internet and try again.'));
    }
  }

  const confirmSignOut = () =>
    confirm(tr('Sign out?'), tr('Saved data on this phone will be removed.'), tr('Sign out'), () => void signOut(), true, 'log-out-outline');

  return (
    <Page>
      <Card>
        <View style={{ alignItems: 'center', gap: 8 }}>
          <Avatar name={user.fullName} size={88} />
          <Text style={[styles.title, { textAlign: 'center' }]}>{user.fullName}</Text>
          <Text style={styles.muted}>{user.email}</Text>
          <Badge status={String(user.effectiveRole).replace(/_/g, ' ')} tone="primary" />
        </View>
      </Card>

      <ChildSwitcher />
      {child ? (
        <Details
          title={user.effectiveRole === 'parent' ? child.fullName : tr('Student details')}
          rows={[
            ['card-outline', tr('Admission number'), child.admissionNumber],
            ['school-outline', tr('Class'), [child.className, child.sectionName].filter(Boolean).join(' · ')],
            ['list-outline', tr('Roll number'), child.rollNumber],
            ['calendar-outline', tr('Date of birth'), date(child.dateOfBirth)],
            ['person-outline', tr('Gender'), words(child.gender)],
            ['water-outline', tr('Blood group'), child.bloodGroup],
            ['time-outline', tr('Admission date'), date(child.admissionDate)],
            ['location-outline', tr('Address'), child.address],
          ]}
        />
      ) : null}
      {teacher ? (
        <Details
          title={tr('Work details')}
          rows={[
            ['card-outline', tr('Employee code'), teacher.employeeCode],
            ['briefcase-outline', tr('Job title'), teacher.designation],
            ['library-outline', tr('Department'), teacher.department],
            ['ribbon-outline', tr('Qualification'), teacher.qualification],
            ['call-outline', tr('Phone'), teacher.phone],
            ['mail-outline', tr('Work email'), teacher.email],
            ['calendar-outline', tr('Joining date'), date(teacher.joiningDate)],
          ]}
        />
      ) : null}

      <Card title={organization?.name} right={organization?.logoUrl ? <Avatar name={organization.name} size={40} image={organization.logoUrl} /> : null}>
        <Text style={styles.muted}>{campus ? campus.name : tr('School')}</Text>
      </Card>

      <ChangeLocation />

      <Card title={tr('Language')}>
        <LanguageSwitch />
      </Card>

      <Card title={tr('Help')}>
        <Button
          title={tr('Show setup guide')}
          kind="soft"
          icon="help-circle-outline"
          onPress={() => {
            // Leave first: the guide opens over the tabs.
            router.back();
            void replayGuide(uid);
          }}
        />
      </Card>

      <Card title={tr('Security')}>
        <Button title={tr('Change password')} kind="soft" icon="key-outline" onPress={resetPassword} />
        {error ? <Notice tone="danger" text={error} /> : null}
      </Card>
      <Button title={tr('Sign out')} kind="danger" icon="log-out-outline" onPress={confirmSignOut} />
      <Text style={[styles.muted, { textAlign: 'center' }]}>{tr('TaleemCore version {v}', { v: Constants.expoConfig?.version })}</Text>
    </Page>
  );
}
