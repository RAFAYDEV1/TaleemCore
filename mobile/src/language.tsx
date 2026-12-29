import AsyncStorage from '@react-native-async-storage/async-storage';
import { reloadAppAsync } from 'expo';
import { I18nManager, Platform, View } from 'react-native';
import { getLanguage, Language, setLanguage } from './i18n';
import { Button, styles } from './ui';

const KEY = 'language';

function apply(language: Language) {
  setLanguage(language);
  const rtl = language === 'ur';
  if (Platform.OS === 'web') document.documentElement.dir = rtl ? 'rtl' : 'ltr';
  else {
    I18nManager.allowRTL(rtl);
    I18nManager.forceRTL(rtl);
  }
}

export async function loadLanguage() {
  apply((await AsyncStorage.getItem(KEY).catch(() => null)) === 'ur' ? 'ur' : 'en');
}

/** The layout direction only changes on a fresh start, so the app restarts itself. */
async function changeLanguage(language: Language) {
  if (language === getLanguage()) return;
  await AsyncStorage.setItem(KEY, language);
  apply(language);
  await reloadAppAsync();
}

export function LanguageSwitch() {
  return (
    <View style={[styles.wrap, { justifyContent: 'center' }]}>
      <Button kind="chip" title="English" selected={getLanguage() === 'en'} onPress={() => void changeLanguage('en')} />
      <Button kind="chip" title="اردو" selected={getLanguage() === 'ur'} onPress={() => void changeLanguage('ur')} />
    </View>
  );
}
