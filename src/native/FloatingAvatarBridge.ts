import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import type { NativeModule } from 'react-native';
import type { FloatingBubbleState, GroupType } from '../types/models';

export const FLOATING_AVATAR_EVENT_NAME = 'PawPingFloatingAvatarEvent';
export const DEFAULT_SPEECH_DURATION_MS = 5000;

export type FloatingAvatarEventType = 'tap' | 'longPress' | 'dismissed';

export interface FloatingAvatarEvent {
  event: FloatingAvatarEventType;
  bubbleType: GroupType;
  bubbleId?: string;
  groupId?: string | null;
  memberId?: string | null;
}

export interface TrackedOverlayTarget {
  holderKey: string;
  groupId: string;
  userId: string;
  name?: string;
  isPartner?: boolean;
}

export interface NativeBuzzContext {
  supabaseUrl: string;
  anonKey: string;
  accessToken: string;
  refreshToken?: string | null;
  userId: string;
  partnerGroupId: string | null;
  partnerUserId: string | null;
  partnerName?: string | null;
  circleGroupId: string | null;
  circleUserIds: string[];
  circles?: Array<{ groupId: string; name?: string; userIds: string[] }>;
  trackedTargets?: TrackedOverlayTarget[];
  shareGroupIds?: string[];
}

export interface DeviceBackgroundInfo {
  manufacturer: string;
  ignoringBatteryOptimizations: boolean;
  hasOemAutoStartIntent: boolean;
}

export interface NativeRefreshedTokens {
  accessToken: string;
  refreshToken: string;
  refreshedAtMs?: number;
}

interface NativeFloatingAvatarModule extends NativeModule {
  hasOverlayPermission(): Promise<boolean>;
  requestOverlayPermission(): Promise<void>;
  isIgnoringBatteryOptimizations?(): Promise<boolean>;
  requestIgnoreBatteryOptimizations(): Promise<void>;
  getDeviceBackgroundInfo?(): Promise<DeviceBackgroundInfo>;
  openOemAutoStartSettings?(): Promise<boolean>;
  restoreBubblesIfEnabled?(): Promise<boolean>;
  updateBubble(stateJson: string): Promise<void>;
  showSpeechBubble(
    bubbleType: string,
    text: string,
    durationMs: number,
  ): Promise<void>;
  showSpeechBubbleForId?(
    bubbleId: string,
    bubbleType: string,
    text: string,
    durationMs: number,
  ): Promise<void>;
  triggerBackgroundVibration(patternMs: number[]): Promise<void>;
  triggerBackgroundVibrationWithUrgency?(
    patternMs: number[],
    urgent: boolean,
  ): Promise<void>;
  getVibrateInSilentMode?(): Promise<boolean>;
  setVibrateInSilentMode?(enabled: boolean): Promise<void>;
  testBuzzVibration?(): Promise<boolean>;
  stopAllBubbles(): Promise<void>;
  syncBuzzContext?(contextJson: string): Promise<void>;
  setJsActive?(active: boolean): void;
  consumeRefreshedTokens?(): Promise<string | null>;
  claimBuzzIfUnseen?(buzzId: string): Promise<boolean>;
  markBuzzSeen?(buzzId: string): void;
  notifyGpsMoving?(): void;
  getDeviceActivity?(): Promise<string>;
  hasUsageStatsPermission?(): Promise<boolean>;
  requestUsageStatsPermission?(): Promise<void>;
}

const lastBubbleStates: Record<string, FloatingBubbleState> = {};
const lastSentBubbleJson: Record<string, string> = {};
let cachedEmitter: NativeEventEmitter | null = null;

function getNativeModule(): NativeFloatingAvatarModule | null {
  if (Platform?.OS !== 'android') {
    return null;
  }
  const candidate = (
    NativeModules as Record<string, NativeFloatingAvatarModule | undefined> | undefined
  )?.FloatingAvatarModule;
  return candidate ?? null;
}

function logUnavailable(action: string, detail?: string): void {
  const platformLabel = Platform?.OS ?? 'unknown';
  const suffix = detail ? ` (${detail})` : '';
  console.log(
    `[FloatingAvatarBridge] Skipping ${action}${suffix}: native FloatingAvatarModule is unavailable on "${platformLabel}". Build and run an Android dev client ("npx expo run:android") to enable system overlays.`,
  );
}

function normalizeBubbleType(bubbleType: GroupType): GroupType {
  return bubbleType === 'circle' ? 'circle' : 'partner';
}

function normalizeBubbleState(state: FloatingBubbleState): FloatingBubbleState {
  const bubbleType = normalizeBubbleType(state.bubbleType);
  const bubbleId = state.bubbleId?.trim() ? state.bubbleId.trim() : bubbleType;
  return {
    bubbleType,
    bubbleId,
    visible: Boolean(state.visible),
    animal: state.animal,
    accentColor:
      state.accentColor || (bubbleType === 'circle' ? '#D0F4DE' : '#FFE4EC'),
    label: state.label ?? '',
    memberCount:
      typeof state.memberCount === 'number' && Number.isFinite(state.memberCount)
        ? Math.max(0, Math.round(state.memberCount))
        : undefined,
    batteryLevel:
      typeof state.batteryLevel === 'number' && Number.isFinite(state.batteryLevel)
        ? Math.min(100, Math.max(0, Math.round(state.batteryLevel)))
        : null,
    isCharging: Boolean(state.isCharging),
    moodEmoji: state.moodEmoji ?? null,
    reaction: state.reaction ?? 'idle',
    speechText: state.speechText?.trim() ? state.speechText.trim() : null,
    speechDurationMs:
      typeof state.speechDurationMs === 'number' &&
      Number.isFinite(state.speechDurationMs) &&
      state.speechDurationMs > 0
        ? Math.round(state.speechDurationMs)
        : DEFAULT_SPEECH_DURATION_MS,
    thoughtText: state.thoughtText?.trim()
      ? state.thoughtText.trim().slice(0, 80)
      : null,
  };
}

/**
 * True only when running inside an Android build that includes `FloatingAvatarModule`.
 */
export function isNativeOverlayAvailable(): boolean {
  return getNativeModule() !== null;
}

/**
 * Checks whether `SYSTEM_ALERT_WINDOW` ("Display over other apps") is currently granted.
 */
export async function hasOverlayPermission(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable('hasOverlayPermission');
    return false;
  }
  return nativeModule.hasOverlayPermission();
}

/**
 * Opens Android's "Display over other apps" settings screen for PawPing.
 */
export async function requestOverlayPermission(): Promise<void> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable('requestOverlayPermission');
    return;
  }
  await nativeModule.requestOverlayPermission();
}

/**
 * Checks whether PawPing is currently exempt from Android Doze / battery optimizations.
 */
export async function isIgnoringBatteryOptimizations(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.isIgnoringBatteryOptimizations !== 'function') {
    logUnavailable('isIgnoringBatteryOptimizations');
    return false;
  }
  return nativeModule.isIgnoringBatteryOptimizations();
}

/**
 * Requests exemption from battery optimizations so floating bubbles stay responsive in background.
 */
export async function requestIgnoreBatteryOptimizations(): Promise<void> {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable('requestIgnoreBatteryOptimizations');
    return;
  }
  await nativeModule.requestIgnoreBatteryOptimizations();
}

export async function getDeviceBackgroundInfo(): Promise<DeviceBackgroundInfo> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.getDeviceBackgroundInfo !== 'function') {
    return {
      manufacturer: 'Android',
      ignoringBatteryOptimizations: false,
      hasOemAutoStartIntent: false,
    };
  }
  try {
    return await nativeModule.getDeviceBackgroundInfo();
  } catch {
    return {
      manufacturer: 'Android',
      ignoringBatteryOptimizations: false,
      hasOemAutoStartIntent: false,
    };
  }
}

export async function openOemAutoStartSettings(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.openOemAutoStartSettings !== 'function') {
    logUnavailable('openOemAutoStartSettings');
    return false;
  }
  try {
    return Boolean(await nativeModule.openOemAutoStartSettings());
  } catch {
    return false;
  }
}

export async function restoreBubblesIfEnabled(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.restoreBubblesIfEnabled !== 'function') {
    return false;
  }
  try {
    return Boolean(await nativeModule.restoreBubblesIfEnabled());
  } catch {
    return false;
  }
}

/**
 * Starts, updates, or hides either the `partner` or `circle` floating avatar bubble.
 */
export async function updateBubble(state: FloatingBubbleState): Promise<void> {
  const normalized = normalizeBubbleState(state);
  const key = normalized.bubbleId ?? normalized.bubbleType;
  lastBubbleStates[key] = normalized;

  const serialized = JSON.stringify(normalized);
  if (lastSentBubbleJson[key] === serialized) {
    return;
  }

  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable(
      'updateBubble',
      `${key}, visible=${normalized.visible}, animal=${normalized.animal}`,
    );
    return;
  }
  lastSentBubbleJson[key] = serialized;
  await nativeModule.updateBubble(serialized);
}

/**
 * Convenience helper to hide a single bubble (`partner`, `circle`, or `circle:<groupId>`) without stopping others.
 */
export async function hideBubble(bubbleType: GroupType, bubbleId?: string): Promise<void> {
  const normalizedType = normalizeBubbleType(bubbleType);
  const key = bubbleId?.trim() ? bubbleId.trim() : normalizedType;
  const previous = lastBubbleStates[key];
  const hiddenState: FloatingBubbleState = previous
    ? { ...previous, bubbleId: key, visible: false, speechText: null, thoughtText: null }
    : {
        bubbleType: normalizedType,
        bubbleId: key,
        visible: false,
        animal: normalizedType === 'circle' ? 'shiba' : 'bunny',
        accentColor: normalizedType === 'circle' ? '#D0F4DE' : '#FFE4EC',
        label: normalizedType === 'circle' ? 'Friend Circle' : 'Partner',
        batteryLevel: null,
        isCharging: false,
        moodEmoji: null,
        reaction: 'idle',
        speechText: null,
        thoughtText: null,
      };
  await updateBubble(hiddenState);
}

/**
 * Displays an attached rounded speech bubble above/beside an active floating avatar.
 * Used for incoming tap/buzz messages, status updates, and ~1 km proximity alerts.
 */
export async function showSpeechBubble(
  bubbleType: GroupType,
  text: string,
  durationMs: number = DEFAULT_SPEECH_DURATION_MS,
  bubbleId?: string,
): Promise<void> {
  const normalizedType = normalizeBubbleType(bubbleType);
  const cleanText = text?.trim() ?? '';
  if (!cleanText) {
    return;
  }
  const safeDuration =
    Number.isFinite(durationMs) && durationMs > 0
      ? Math.round(durationMs)
      : DEFAULT_SPEECH_DURATION_MS;

  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable(
      'showSpeechBubble',
      `${bubbleId ?? normalizedType}: "${cleanText}" (${safeDuration}ms)`,
    );
    return;
  }
  if (bubbleId?.trim() && typeof nativeModule.showSpeechBubbleForId === 'function') {
    await nativeModule.showSpeechBubbleForId(
      bubbleId.trim(),
      normalizedType,
      cleanText,
      safeDuration,
    );
    return;
  }
  await nativeModule.showSpeechBubble(normalizedType, cleanText, safeDuration);
}

/**
 * Triggers a custom Android waveform vibration (`[delay, vibrate, pause, ...]`)
 * even when the main Activity is closed or backgrounded.
 */
export async function triggerBackgroundVibration(
  patternMs: number[],
  urgent = false,
): Promise<void> {
  if (!Array.isArray(patternMs) || patternMs.length === 0) {
    return;
  }
  const sanitized = patternMs.map((value) =>
    Number.isFinite(value) && value > 0 ? Math.min(5000, Math.round(value)) : 0,
  );

  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable('triggerBackgroundVibration', `[${sanitized.join(', ')}]`);
    return;
  }
  if (typeof nativeModule.triggerBackgroundVibrationWithUrgency === 'function') {
    await nativeModule.triggerBackgroundVibrationWithUrgency(sanitized, urgent);
    return;
  }
  await nativeModule.triggerBackgroundVibration(sanitized);
}

export async function getVibrateInSilentMode(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.getVibrateInSilentMode !== 'function') {
    return true;
  }
  try {
    return Boolean(await nativeModule.getVibrateInSilentMode());
  } catch {
    return true;
  }
}

export async function setVibrateInSilentMode(enabled: boolean): Promise<void> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.setVibrateInSilentMode !== 'function') {
    return;
  }
  await nativeModule.setVibrateInSilentMode(Boolean(enabled));
}

export async function testBuzzVibration(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.testBuzzVibration !== 'function') {
    logUnavailable('testBuzzVibration');
    return false;
  }
  try {
    return Boolean(await nativeModule.testBuzzVibration());
  } catch {
    return false;
  }
}

/**
 * Hides both `partner` and `circle` bubbles and stops `FloatingAvatarService`.
 */
export async function stopAllBubbles(): Promise<void> {
  Object.keys(lastBubbleStates).forEach((k) => delete lastBubbleStates[k]);
  Object.keys(lastSentBubbleJson).forEach((k) => delete lastSentBubbleJson[k]);

  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable('stopAllBubbles');
    return;
  }
  await nativeModule.stopAllBubbles();
}

/**
 * Persists the current Supabase auth & recipient context natively so tapping a floating bubble
 * can still send a short buzz even after the React Native app has been closed/swiped away.
 */
export async function syncBuzzContext(ctx: NativeBuzzContext | null): Promise<void> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.syncBuzzContext !== 'function') {
    logUnavailable('syncBuzzContext');
    return;
  }
  await nativeModule.syncBuzzContext(ctx ? JSON.stringify(ctx) : '');
}

export function setJsActive(active: boolean): void {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.setJsActive !== 'function') {
    return;
  }
  try {
    nativeModule.setJsActive(active);
  } catch {
    // non-fatal
  }
}

/**
 * If the native foreground service rotated Supabase refresh tokens while the app was closed,
 * returns and clears the rotated pair so JS can hydrate `supabase.auth.setSession(...)` before auto-refreshing.
 */
export async function consumeRefreshedTokens(): Promise<NativeRefreshedTokens | null> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.consumeRefreshedTokens !== 'function') {
    return null;
  }
  try {
    const raw = await nativeModule.consumeRefreshedTokens();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeRefreshedTokens>;
    if (parsed.accessToken && parsed.refreshToken) {
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        refreshedAtMs: parsed.refreshedAtMs,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Atomically checks and records a buzz ID in native memory so Realtime, Push, and Native Poller
 * never double-vibrate for the same buzz. Returns true only on the first claim.
 */
export async function claimBuzzIfUnseen(buzzId: string): Promise<boolean> {
  const clean = buzzId?.trim();
  if (!clean) return true;
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.claimBuzzIfUnseen !== 'function') {
    return true;
  }
  try {
    return Boolean(await nativeModule.claimBuzzIfUnseen(clean));
  } catch {
    return true;
  }
}

/**
 * Records a buzz ID already handled by JS Realtime so the native foreground poller
 * will never double-vibrate for the same buzz.
 */
export function markBuzzSeen(buzzId: string): void {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.markBuzzSeen !== 'function') {
    return;
  }
  try {
    nativeModule.markBuzzSeen(buzzId);
  } catch {
    // non-fatal
  }
}

export function notifyGpsMoving(): void {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.notifyGpsMoving !== 'function') {
    return;
  }
  try {
    nativeModule.notifyGpsMoving();
  } catch {
    // non-fatal
  }
}

/**
 * Returns native Android device state when stationary: 'sleeping' (screen off/locked),
 * 'gaming' (if Usage Access granted and a game is in foreground), or 'using_phone'.
 */
export async function getDeviceActivity(): Promise<'sleeping' | 'gaming' | 'using_phone' | null> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.getDeviceActivity !== 'function') {
    return null;
  }
  try {
    const raw = await nativeModule.getDeviceActivity();
    if (raw === 'sleeping' || raw === 'gaming' || raw === 'using_phone') {
      return raw;
    }
    return 'using_phone';
  } catch {
    return null;
  }
}

export async function hasUsageStatsPermission(): Promise<boolean> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.hasUsageStatsPermission !== 'function') {
    return false;
  }
  try {
    return Boolean(await nativeModule.hasUsageStatsPermission());
  } catch {
    return false;
  }
}

export async function requestUsageStatsPermission(): Promise<void> {
  const nativeModule = getNativeModule();
  if (!nativeModule || typeof nativeModule.requestUsageStatsPermission !== 'function') {
    logUnavailable('requestUsageStatsPermission');
    return;
  }
  await nativeModule.requestUsageStatsPermission();
}

/**
 * Subscribes to native floating bubble gesture events (`tap`, `longPress`, `dismissed`).
 * Returns an unsubscribe callback (safe no-op outside Android dev builds).
 */
export function addFloatingAvatarListener(
  listener: (event: FloatingAvatarEvent) => void,
): () => void {
  const nativeModule = getNativeModule();
  if (!nativeModule) {
    logUnavailable('addFloatingAvatarListener');
    return () => {};
  }

  if (!cachedEmitter) {
    cachedEmitter = new NativeEventEmitter(nativeModule);
  }

  const subscription = cachedEmitter.addListener(
    FLOATING_AVATAR_EVENT_NAME,
    (raw: unknown) => {
      if (!raw || typeof raw !== 'object') {
        return;
      }
      const record = raw as Record<string, unknown>;
      const event = record.event;
      if (event !== 'tap' && event !== 'longPress' && event !== 'dismissed') {
        return;
      }
      const bubbleType: GroupType =
        record.bubbleType === 'circle' ? 'circle' : 'partner';
      const bubbleId =
        typeof record.bubbleId === 'string' && record.bubbleId.trim()
          ? record.bubbleId.trim()
          : bubbleType;
      const circleParts = bubbleId.startsWith('circle:')
        ? bubbleId.slice('circle:'.length).split(':')
        : [];
      const groupId =
        typeof record.groupId === 'string' && record.groupId.trim()
          ? record.groupId.trim()
          : (circleParts[0]?.trim() || null);
      const memberId =
        typeof record.memberId === 'string' && record.memberId.trim()
          ? record.memberId.trim()
          : (circleParts[1]?.trim() || null);
      listener({ event, bubbleType, bubbleId, groupId, memberId });
    },
  );

  return () => {
    subscription.remove();
  };
}

/**
 * Convenience listener invoked when the user drags a floating bubble onto the `×` dismiss target.
 */
export function addBubbleDismissListener(
  onDismissed: (bubbleType: GroupType, groupId?: string | null, memberId?: string | null) => void,
): () => void {
  return addFloatingAvatarListener((payload) => {
    if (payload.event === 'dismissed') {
      onDismissed(payload.bubbleType, payload.groupId ?? null, payload.memberId ?? null);
    }
  });
}

export const FloatingAvatarBridge = {
  isNativeOverlayAvailable,
  hasOverlayPermission,
  requestOverlayPermission,
  isIgnoringBatteryOptimizations,
  requestIgnoreBatteryOptimizations,
  getDeviceBackgroundInfo,
  openOemAutoStartSettings,
  restoreBubblesIfEnabled,
  updateBubble,
  hideBubble,
  showSpeechBubble,
  triggerBackgroundVibration,
  getVibrateInSilentMode,
  setVibrateInSilentMode,
  testBuzzVibration,
  stopAllBubbles,
  syncBuzzContext,
  setJsActive,
  consumeRefreshedTokens,
  claimBuzzIfUnseen,
  markBuzzSeen,
  notifyGpsMoving,
  getDeviceActivity,
  hasUsageStatsPermission,
  requestUsageStatsPermission,
  addFloatingAvatarListener,
  addBubbleDismissListener,
};

export default FloatingAvatarBridge;
