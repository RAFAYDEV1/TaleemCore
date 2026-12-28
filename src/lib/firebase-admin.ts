import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
      // Setting a user's password needs credentials. Without this the platform's own (Cloud Run) credentials are used.
      ...(process.env.FIREBASE_SERVICE_ACCOUNT && { credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) }),
    });

export const adminAuth = getAuth(adminApp);
