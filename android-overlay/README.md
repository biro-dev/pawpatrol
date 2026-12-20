# PawPing Android Floating Avatar Overlay (`com.pawping.overlay`)

Native Android overlay implementation powering PawPing's **independent Partner and Friend Circle floating animal bubbles** over any app on Android.

---

## Architecture & Owned Files

| File | Responsibility |
| --- | --- |
| `src/main/java/com/pawping/overlay/AvatarBubbleView.kt` | Custom hardware-accelerated Canvas `View` rendering all **8 cute pastel animals** (`bunny`, `cat`, `shiba`, `bear`, `duck`, `frog`, `fox`, `panda`), group-specific rings (blush pink for **Partner**, mint/sky sweep gradient + member count badge for **Friend Circle**), battery % + charging pill, mood/reaction badge, tap spring-bounce + wiggle + floating hearts animation, and an attached auto-hiding rounded **speech bubble** (`speechText`, default `5000 ms`). |
| `src/main/java/com/pawping/overlay/FloatingAvatarService.kt` | Sticky Foreground `Service` (`foregroundServiceType="specialUse"`, low-importance channel `"PawPing Floating Avatars"`) managing **up to two independent `WindowManager` `TYPE_APPLICATION_OVERLAY` windows** (`partner` & `circle`), smooth drag + magnetic edge-snapping, bottom circular `×` dismiss drop target, single-tap & 500 ms long-press deep-link gestures, and background waveform vibrations (`VibrationEffect.createWaveform`). |
| `src/main/java/com/pawping/overlay/FloatingAvatarModule.kt` | React Native `NativeModule` (`FloatingAvatarModule`) exposing overlay permission checks/requests, battery-optimization exemption prompt, `updateBubble`, `showSpeechBubble`, `triggerBackgroundVibration`, `stopAllBubbles`, and `NativeEventEmitter` gesture events (`PawPingFloatingAvatarEvent`). |
| `src/main/java/com/pawping/overlay/FloatingAvatarPackage.kt` | `ReactPackage` registering `FloatingAvatarModule` with React Native (`0.76+` compatible). |
| `../plugins/withFloatingAvatar.ts` | Expo Config Plugin (`@expo/config-plugins`) that injects required Android permissions + `<service>` declaration (`PROPERTY_SPECIAL_USE_FGS_SUBTYPE`), copies the 4 Kotlin files into `android/app/src/main/java/com/pawping/overlay/`, and registers `FloatingAvatarPackage()` in `MainApplication.kt` during `npx expo prebuild`. |
| `../src/native/FloatingAvatarBridge.ts` | Type-safe TypeScript bridge around `NativeModules.FloatingAvatarModule` using `FloatingBubbleState` (`src/types/models.ts`) with safe console-logged no-ops when running in Jest, web, or Expo Go. |

---

## Building & Running (Android Dev Build Required)

Because `SYSTEM_ALERT_WINDOW` system overlays and custom Kotlin foreground services are not part of Expo Go, build a custom Expo Development Client:

```bash
# 1. Install JS dependencies
npm install

# 2. Generate native Android project & apply ./plugins/withFloatingAvatar
npx expo prebuild --platform android --clean

# 3. Compile and install on a connected Android device or emulator
npx expo run:android
```

---

## Permissions & Android 14 (`API 34+`) Compliance

`plugins/withFloatingAvatar.ts` ensures `AndroidManifest.xml` declares:

- `android.permission.SYSTEM_ALERT_WINDOW` — draw draggable Partner & Friend Circle avatar bubbles over other apps.
- `android.permission.FOREGROUND_SERVICE` & `android.permission.FOREGROUND_SERVICE_SPECIAL_USE` — keep floating bubbles alive while PawPing is closed or backgrounded, paired with `<property android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE" ... />` on `com.pawping.overlay.FloatingAvatarService`.
- `android.permission.VIBRATE` — play custom buzz waveforms (`short`, `double`, `heartbeat`, `sos`) even when the main Activity is not open.
- `android.permission.POST_NOTIFICATIONS` — display the silent, low-importance `"PawPing Floating Avatars"` foreground service notification (includes a quick **Hide bubbles** action).
- `android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` — optional one-tap exemption prompt so OEM battery savers do not kill the floating overlay service.

---

## Overlay Gestures & Deep Links

Each floating bubble (`partner` and `circle`) independently handles:

1. **Single Tap** (`< 450 ms`, minimal movement):
   - Triggers `AvatarBubbleView.playTapAnimation()` (damped spring bounce + wiggle + floating pastel hearts) and `HapticFeedbackConstants.CONTEXT_CLICK`.
   - Emits `{ event: "tap", bubbleType }` to JS via `PawPingFloatingAvatarEvent`.
   - Tapping directly on an open speech bubble dismisses just the speech bubble early.
2. **Long-Press / Hold** (`>= 500 ms`, minimal movement):
   - Fires haptic confirmation (`CONFIRM` / `LONG_PRESS`) and launches:
     - Partner bubble: `partnermap://dashboard?tab=partner`
     - Friend Circle bubble: `partnermap://dashboard?tab=friends`
     with `FLAG_ACTIVITY_NEW_TASK | FLAG_ACTIVITY_SINGLE_TOP`.
   - Emits `{ event: "longPress", bubbleType }` to JS.
3. **Drag & Edge Snap**:
   - Smoothly follows finger across screen; on release, animates to the nearest left/right screen edge while respecting status bar, navigation bar, and display cutout insets, and persists the docked side + vertical offset in `SharedPreferences`.
   - Speech bubbles automatically expand **inward** (leftward when docked right, rightward when docked left) and flip **below** the avatar when docked near the top status bar.
4. **Drag onto Bottom `×` Dismiss Target**:
   - While dragging, a circular `×` target animates up at the bottom center of the screen with magnetic snap-in + haptic tick on hover.
   - Dropping a bubble onto `×` hides **only that bubble**, emits `{ event: "dismissed", bubbleType }` to JS so the corresponding toggle updates, and automatically stops `FloatingAvatarService` once no bubbles remain visible.
