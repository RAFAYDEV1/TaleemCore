# TaleemCore mobile app

Expo (React Native) client for students, parents, teachers and school administrators. It only talks to the `/api` of this repository.

## Run

```
npm install
cp .env.example .env.local   # set EXPO_PUBLIC_API_URL
npm start
npm test && npm run typecheck
```

Start the API from the repository root with `npm run dev`. Sign-in is email and password. Accounts that used Google on the web can set a password with "Set or reset password".

## Before release

1. Apply `drizzle/0001_*.sql` to the server database (new read-state, device-token and push columns).
2. `eas init` (adds the project id push needs), then add Android FCM credentials with `eas credentials`.
3. Set `EXPO_PUBLIC_API_URL` to an https URL in the EAS `preview` and `production` environments.
4. `eas build -p android --profile preview`, test on real phones, then `production` and `eas submit`.
5. Check `src/firebase-config.json` matches the root `firebase-applet-config.json`.

## Not in this version

Google sign-in, teacher exam-mark entry, study-material downloads, and live (non-demo) online payments: the server has no gateway callback yet, so live schools see the 1Bill consumer number instead.
