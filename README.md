# PawPing — Cute Animal Partner & Friend Circle Map App (Android)

Private Android location-sharing and buzz app with a cozy pastel animal theme, dual floating animal bubbles (`Partner` + `Friend Circle`), custom vibration patterns, talking speech bubbles, and 100% free backend & maps.

## Stack (Free, No Credit Card Required)
- **App:** React Native + Expo Development Build (TypeScript, Android)
- **Maps:** `@maplibre/maplibre-react-native` + OpenFreeMap Positron pastel tiles (no API key required)
- **Backend:** Supabase Free Tier (Auth, Postgres, Realtime, RLS, Edge Functions) + Expo Push / FCM
- **Floating Avatars:** Custom Kotlin Android `SYSTEM_ALERT_WINDOW` foreground service (`android-overlay/`) wired via `plugins/withFloatingAvatar.ts`

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install --legacy-peer-deps
   ```
2. **Run tests & typecheck:**
   ```bash
   npm test
   npm run typecheck
   ```
3. **Configure Supabase (optional — runs in local Demo Mode without `.env`):**
   - Copy `.env.example` to `.env` and fill in `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`.
   - Enable **Anonymous Sign-Ins** in Supabase Auth.
   - Apply `supabase/migrations/0001_initial.sql` in the Supabase SQL Editor.
   - Deploy `supabase/functions/send-buzz-push/index.ts`.
4. **Build & run Android Dev Client:**
   ```bash
   npx expo prebuild --platform android
   npx expo run:android
   ```
   *(Standard Expo Go does not support native `SYSTEM_ALERT_WINDOW` floating bubbles — use an Android Dev Build.)*

## Demo Mode Codes
When running without Supabase env vars, you can test pairing right away with:
- `DEMOPT` — joins a simulated Partner pair
- `DEMOCR` — joins a simulated Friend Circle

## Architecture

```mermaid
flowchart LR
    App["React Native / Expo Android App"] -->|Map Tiles| MapLibre["MapLibre + OpenFreeMap"]
    App -->|Native Bridge| Overlay["Custom Kotlin Floating Avatar Service (SYSTEM_ALERT_WINDOW)"]
    App -->|Auth, Realtime & RLS| Supabase[("Supabase (Postgres + Edge Functions)")]
    Supabase -->|Push Notifications| Push["Expo Push / FCM"]
    Push -->|Background Updates| App
```

## License

This project is licensed under the [MIT License](./LICENSE).
