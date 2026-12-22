import AsyncStorage from '@react-native-async-storage/async-storage';
import { initializeApp } from 'firebase/app';
import * as firebaseAuth from 'firebase/auth';
import config from './firebase-config.json';

// getReactNativePersistence exists in Firebase's React Native build but not in its web typings.
const persistence = (firebaseAuth as any).getReactNativePersistence(AsyncStorage);

export const auth = firebaseAuth.initializeAuth(initializeApp(config), { persistence });
