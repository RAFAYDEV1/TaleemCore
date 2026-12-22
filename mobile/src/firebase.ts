import AsyncStorage from '@react-native-async-storage/async-storage';
import { initializeApp } from 'firebase/app';
import * as firebaseAuth from 'firebase/auth';
import config from './firebase-config.json';

// getReactNativePersistence exists in Firebase's React Native build but not in its web build or typings.
const nativePersistence = (firebaseAuth as any).getReactNativePersistence;
const app = initializeApp(config);

export const auth = nativePersistence
  ? firebaseAuth.initializeAuth(app, { persistence: nativePersistence(AsyncStorage) })
  : firebaseAuth.getAuth(app);

// Test environments only.
const emulator = process.env.EXPO_PUBLIC_AUTH_EMULATOR;
if (emulator) firebaseAuth.connectAuthEmulator(auth, emulator, { disableWarnings: true });
