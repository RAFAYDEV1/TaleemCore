import { tr } from './i18n';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { guideSteps } from './guideSteps';
import { queryClient } from './query';
import { useSession } from './session';
import { space } from './theme';
import { Button, colors, styles, Text } from './ui';

// shortcut: remembered on this phone only, move to the profile row if it must follow the account across devices.
const storageKey = (uid: string) => `guide-seen:${uid}`;
const queryKey = (uid: string) => ['guide', uid];

export async function replayGuide(uid: string) {
  await AsyncStorage.removeItem(storageKey(uid));
  queryClient.setQueryData(queryKey(uid), false);
}

/** Walks a new user through every tab they have, until they finish or skip it all. */
export function Guide({ tabs }: { tabs: string[] }) {
  const { uid } = useSession();
  const { data: seen } = useQuery({
    queryKey: queryKey(uid),
    queryFn: async () => !!(await AsyncStorage.getItem(storageKey(uid))),
    staleTime: Infinity,
    networkMode: 'always',
  });
  if (seen !== false) return null;
  const close = () => {
    void AsyncStorage.setItem(storageKey(uid), '1');
    queryClient.setQueryData(queryKey(uid), true);
  };
  return <Steps tabs={tabs} onClose={close} />;
}

function Steps({ tabs, onClose }: { tabs: string[]; onClose: () => void }) {
  const { role } = useSession();
  const { bottom } = useSafeAreaInsets();
  const steps = guideSteps(role, tabs);
  const [index, setIndex] = useState(0);
  const [skipped, setSkipped] = useState<number[]>([]);
  // Past the last step is the list of what was skipped.
  const step = steps[index];

  useEffect(() => {
    if (step) router.navigate(step.tab === 'index' ? '/' : (`/${step.tab}` as never));
  }, [step?.tab]);

  function move(skip: boolean) {
    const left = skip ? [...new Set([...skipped, index])] : skipped.filter((i) => i !== index);
    setSkipped(left);
    if (index + 1 >= steps.length && !left.length) onClose();
    else setIndex(index + 1);
  }

  return (
    // Sits just above the tab bar.
    <View style={{ position: 'absolute', left: space.lg, right: space.lg, bottom: Math.max(bottom, space.md) + 76 }}>
      <View style={[styles.card, { borderWidth: 1, borderColor: colors.primary, elevation: 8, maxHeight: 380 }]} accessibilityLiveRegion="polite">
        {step ? (
          <>
            <View style={styles.row}>
              <Text style={[styles.heading, { flex: 1 }]} accessibilityRole="header">{tr(step.title)}</Text>
              <Text style={styles.muted}>{tr('Step {n} of {total}', { n: index + 1, total: steps.length })}</Text>
            </View>
            <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: space.sm }}>
              <Text style={styles.text}>{tr(step.text)}</Text>
              {step.todo.map((line, i) => (
                <Text key={line} style={styles.muted}>{i + 1}. {tr(line)}</Text>
              ))}
            </ScrollView>
            <View style={styles.wrap}>
              {index ? <Button title={tr('Back')} kind="soft" onPress={() => setIndex(index - 1)} /> : null}
              <Button title={tr('Skip this step')} kind="soft" grow onPress={() => move(true)} />
              <Button title={index + 1 === steps.length ? tr('Finish') : tr('Next')} grow onPress={() => move(false)} />
            </View>
            <Button title={tr('Skip all')} kind="plain" onPress={onClose} />
          </>
        ) : (
          <>
            <Text style={styles.heading} accessibilityRole="header">{tr('Steps you skipped')}</Text>
            <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: space.sm }}>
              {skipped.map((i) => (
                <Button key={i} title={tr(steps[i].title)} kind="soft" onPress={() => setIndex(i)} />
              ))}
            </ScrollView>
            <Button title={tr('Done')} onPress={onClose} />
          </>
        )}
      </View>
    </View>
  );
}
