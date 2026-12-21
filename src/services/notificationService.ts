import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform, Vibration } from 'react-native';
import {
  generateId,
  getSupabase,
  isSupabaseConfigured,
  subscribeToTable,
  demoBus,
} from '../config/supabase';
import type { BuzzEvent, BuzzPattern, GroupType } from '../types/models';
import { getCurrentUserId, savePushToken } from './authService';
import { submitMutation } from './offlineQueueService';
import { FloatingAvatarBridge } from '../native/FloatingAvatarBridge';

// Shared in-memory dedupe set across Realtime, Push, and Background Task
const handledBuzzIds = new Set<string>();

/** Atomically claims a buzz ID across JS + native Android so no path ever double-vibrates. */
export async function claimBuzzOnce(buzzId: string): Promise<boolean> {
  const clean = buzzId?.trim();
  if (!clean) return true;
  if (handledBuzzIds.has(clean)) return false;
  handledBuzzIds.add(clean);
  if (handledBuzzIds.size > 150) {
    const first = handledBuzzIds.values().next().value;
    if (first) handledBuzzIds.delete(first);
  }
  return FloatingAvatarBridge.claimBuzzIfUnseen(clean);
}

// -----------------------------------------------------------------------------
// Buzz patterns (keep in sync with supabase/functions/send-buzz-push/index.ts)
// -----------------------------------------------------------------------------
export interface BuzzPatternSpec {
  /** Android vibration waveform: [delay, vibrate, pause, vibrate, ...] in ms. */
  vibrationMs: number[];
  label: string;
  emoji: string;
  /** Normal buzzes have a cooldown; SOS does not. */
  cooldownMs: number;
}

export const BUZZ_PATTERNS: Record<BuzzPattern, BuzzPatternSpec> = {
  short: { vibrationMs: [0, 180, 70, 220], label: 'Quick buzz', emoji: '🐾', cooldownMs: 4_000 },
  double: { vibrationMs: [0, 160, 90, 200], label: 'Double tap', emoji: '👋', cooldownMs: 4_000 },
  heartbeat: { vibrationMs: [0, 140, 90, 160, 420, 140, 90, 160], label: 'Heartbeat', emoji: '💗', cooldownMs: 4_000 },
  sos: {
    vibrationMs: [0, 200, 100, 200, 100, 200, 300, 600, 100, 600, 100, 600, 300, 200, 100, 200, 100, 200],
    label: 'SOS',
    emoji: '🚨',
    cooldownMs: 0,
  },
};

export const NOTIFICATION_CHANNELS = {
  buzzNormal: 'buzz-normal',
  buzzSos: 'buzz-sos',
  placesAlerts: 'places-alerts',
} as const;

/** Data payload delivered with every buzz push (mirrors the Edge Function). */
export interface BuzzPushPayload {
  type: 'buzz';
  buzzId: string;
  groupId: string;
  groupType: GroupType;
  fromUserId: string;
  fromName: string;
  pattern: BuzzPattern;
  vibrationMs: number[];
  speechText: string;
  message?: string | null;
}

export function buildBuzzSpeechText(pattern: BuzzPattern, fromName: string, message?: string | null): string {
  if (message && message.trim()) return message.trim().slice(0, 80);
  switch (pattern) {
    case 'sos':
      return `🚨 ${fromName} needs you!`;
    case 'heartbeat':
      return `💗 ${fromName} is thinking of you`;
    case 'double':
      return `${fromName} says hi 👋`;
    default:
      return `${fromName} buzzed you 🐾`;
  }
}

/** Validate / coerce an arbitrary push `data` object into a BuzzPushPayload (or null). */
export function parseBuzzPayload(data: unknown): BuzzPushPayload | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.type !== 'buzz') return null;
  const pattern = (typeof d.pattern === 'string' && d.pattern in BUZZ_PATTERNS ? d.pattern : 'short') as BuzzPattern;
  let vibrationMs = d.vibrationMs;
  if (typeof vibrationMs === 'string') {
    try {
      vibrationMs = JSON.parse(vibrationMs);
    } catch {
      vibrationMs = undefined;
    }
  }
  const fromName = typeof d.fromName === 'string' ? d.fromName : 'Someone';
  return {
    type: 'buzz',
    buzzId: String(d.buzzId ?? ''),
    groupId: String(d.groupId ?? ''),
    groupType: d.groupType === 'circle' ? 'circle' : 'partner',
    fromUserId: String(d.fromUserId ?? ''),
    fromName,
    pattern,
    vibrationMs: Array.isArray(vibrationMs) && vibrationMs.every((n) => typeof n === 'number')
      ? (vibrationMs as number[])
      : BUZZ_PATTERNS[pattern].vibrationMs,
    speechText: typeof d.speechText === 'string' && d.speechText ? d.speechText : buildBuzzSpeechText(pattern, fromName, null),
    message: typeof d.message === 'string' ? d.message : null,
  };
}

// -----------------------------------------------------------------------------
// Feedback (foreground + background vibration)
// -----------------------------------------------------------------------------
export function vibratePattern(pattern: BuzzPattern | number[]): void {
  const ms = Array.isArray(pattern) ? pattern : BUZZ_PATTERNS[pattern].vibrationMs;
  Vibration.cancel();
  Vibration.vibrate(ms, false);
}

/** Play the buzz on-device: waveform vibration + a matching haptic. */
export async function playBuzzFeedback(pattern: BuzzPattern): Promise<void> {
  vibratePattern(BUZZ_PATTERNS[pattern].vibrationMs);
  try {
    if (pattern === 'sos') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    else if (pattern === 'heartbeat') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    else await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {
    // haptics unavailable
  }
}

/** Light tick for avatar taps. */
export async function playTapHaptic(): Promise<void> {
  try {
    await Haptics.selectionAsync();
  } catch {
    // ignore
  }
}

// -----------------------------------------------------------------------------
// Setup: handler, channels, permissions, token
// -----------------------------------------------------------------------------
let configured = false;

export async function setupAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.buzzNormal, {
    name: 'Buzzes',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: BUZZ_PATTERNS.double.vibrationMs,
    lightColor: '#FF9EBB',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    enableVibrate: true,
    showBadge: false,
  });
  await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.buzzSos, {
    name: 'SOS alerts',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: BUZZ_PATTERNS.sos.vibrationMs,
    lightColor: '#FF4D4D',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    bypassDnd: true,
    enableVibrate: true,
    showBadge: true,
  });
  await Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNELS.placesAlerts, {
    name: 'Place alerts',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: BUZZ_PATTERNS.short.vibrationMs,
    lightColor: '#7ED9C3',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
}

/** Call once at app start: foreground handler + Android channels. Idempotent. */
export async function configureNotifications(): Promise<void> {
  if (!configured) {
    configured = true;
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
  }
  await setupAndroidChannels();
}

export async function requestNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const next = await Notifications.requestPermissionsAsync();
  return next.granted;
}

/**
 * Ask for notification permission, fetch the Expo push token and store it on the user's profile
 * (so `send-buzz-push` can reach this phone). Returns the token, or null if unavailable
 * (denied, emulator, or missing EAS project id).
 */
export async function registerForPushNotifications(): Promise<string | null> {
  await configureNotifications();
  if (!(await requestNotificationPermission())) return null;
  try {
    const projectId =
      Constants?.expoConfig?.extra?.eas?.projectId ??
      Constants?.easConfig?.projectId ??
      process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
    const tokenResponse = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    const saved = await savePushToken(tokenResponse.data);
    return saved ? tokenResponse.data : null;
  } catch (err) {
    console.warn('[notificationService] push token unavailable:', err);
    return null;
  }
}

/** Local (non-push) notification, e.g. place enter/exit alerts. */
export async function showLocalNotification(title: string, body: string, channel: keyof typeof NOTIFICATION_CHANNELS = 'placesAlerts'): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    content: { title, body },
    trigger: Platform.OS === 'android' ? { channelId: NOTIFICATION_CHANNELS[channel] } : null,
  });
}

// -----------------------------------------------------------------------------
// Background push handling (app closed / backgrounded)
// -----------------------------------------------------------------------------
export const BACKGROUND_NOTIFICATION_TASK = 'pawping-background-notification';

type BuzzHandler = (payload: BuzzPushPayload) => void | Promise<void>;
let backgroundBuzzHandler: BuzzHandler | null = null;

/**
 * Register what happens when a buzz push arrives while the app is NOT in the foreground — e.g. call
 * `FloatingAvatarBridge.showSpeechBubble(...)`. Must be set at app entry (index.ts), before first render,
 * because the headless JS task starts from a cold module graph.
 */
export function setBackgroundBuzzHandler(handler: BuzzHandler | null): void {
  backgroundBuzzHandler = handler;
}

TaskManager.defineTask<unknown>(BACKGROUND_NOTIFICATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  // Android delivers either `{ data: { dataString } }` (data-only) or a full notification response.
  const raw = data as unknown as {
    data?: { dataString?: string; body?: string };
    notification?: { request?: { content?: { data?: unknown } } };
  };
  let payloadData: unknown = raw.notification?.request?.content?.data;
  if (!payloadData && raw.data?.dataString) {
    try {
      payloadData = JSON.parse(raw.data.dataString);
    } catch {
      payloadData = undefined;
    }
  }
  const payload = parseBuzzPayload(payloadData);
  if (!payload) return;
  if (backgroundBuzzHandler) {
    await backgroundBuzzHandler(payload);
  } else {
    if (payload.buzzId && !(await claimBuzzOnce(payload.buzzId))) return;
    vibratePattern(payload.vibrationMs);
  }
});

/** Register the headless task so buzz pushes vibrate + update the floating bubble with the app closed. */
export async function registerBackgroundNotificationTask(): Promise<void> {
  try {
    await Notifications.registerTaskAsync(BACKGROUND_NOTIFICATION_TASK);
  } catch (err) {
    console.warn('[notificationService] could not register background task', err);
  }
}

// -----------------------------------------------------------------------------
// Foreground listeners
// -----------------------------------------------------------------------------
/**
 * Listen for buzz pushes while the app is open and when the user taps one.
 * `onBuzz` receives (payload, source). Vibration is played automatically for foreground arrivals.
 */
export function addBuzzNotificationListeners(onBuzz: (payload: BuzzPushPayload, source: 'received' | 'opened') => void): () => void {
  const received = Notifications.addNotificationReceivedListener((n) => {
    const payload = parseBuzzPayload(n.request.content.data);
    if (!payload) return;
    void claimBuzzOnce(payload.buzzId).then((unseen) => {
      if (!unseen) return;
      if (Platform.OS === 'android' && FloatingAvatarBridge.isNativeOverlayAvailable()) {
        void FloatingAvatarBridge.triggerBackgroundVibration(
          payload.vibrationMs,
          payload.pattern === 'sos',
        );
      } else {
        vibratePattern(payload.vibrationMs);
      }
      onBuzz(payload, 'received');
    });
  });
  const response = Notifications.addNotificationResponseReceivedListener((r) => {
    const payload = parseBuzzPayload(r.notification.request.content.data);
    if (payload) onBuzz(payload, 'opened');
  });
  return () => {
    received.remove();
    response.remove();
  };
}

// -----------------------------------------------------------------------------
// Sending + receiving buzzes
// -----------------------------------------------------------------------------
const lastBuzzAt = new Map<string, number>();

function cooldownKey(groupId: string): string {
  return groupId;
}

/** Remaining cooldown (ms) before another *normal* buzz may be sent to this group. SOS ignores it. */
export function getBuzzCooldownRemainingMs(groupId: string, pattern: BuzzPattern = 'short', now = Date.now()): number {
  const cd = BUZZ_PATTERNS[pattern].cooldownMs;
  if (cd === 0) return 0;
  const last = lastBuzzAt.get(cooldownKey(groupId)) ?? 0;
  return Math.max(0, last + cd - now);
}

export class BuzzCooldownError extends Error {
  readonly remainingMs: number;
  constructor(remainingMs: number) {
    super(`Wait ${Math.ceil(remainingMs / 1000)}s before buzzing again`);
    this.name = 'BuzzCooldownError';
    this.remainingMs = remainingMs;
  }
}

export interface SendBuzzParams {
  groupId: string;
  /** Recipients: one partner/friend, or every other member for "Whole Circle". */
  toUserIds: string[];
  pattern: BuzzPattern;
  message?: string | null;
}

export interface SendBuzzResult {
  event: BuzzEvent;
  delivery: 'sent' | 'queued';
}

/**
 * Send a buzz. Plays local confirmation haptics, enforces the cooldown (except SOS), and queues the
 * mutation if offline. The server/Edge Function then pushes to the recipients' phones.
 */
export async function sendBuzz(params: SendBuzzParams): Promise<SendBuzzResult> {
  const fromUserId = await getCurrentUserId();
  if (!fromUserId) throw new Error('Not signed in');
  const recipients = Array.from(new Set(params.toUserIds.filter((id) => id !== fromUserId)));
  if (recipients.length === 0) throw new Error('Nobody to buzz yet');

  const remaining = getBuzzCooldownRemainingMs(params.groupId, params.pattern);
  if (remaining > 0) throw new BuzzCooldownError(remaining);

  const event: BuzzEvent = {
    id: generateId(),
    groupId: params.groupId,
    fromUserId,
    toUserIds: recipients,
    pattern: params.pattern,
    message: params.message ? params.message.trim().slice(0, 80) : null,
    createdAt: new Date().toISOString(),
  };
  if (BUZZ_PATTERNS[params.pattern].cooldownMs > 0) {
    lastBuzzAt.set(cooldownKey(params.groupId), Date.now());
  }
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  const delivery = await submitMutation('buzz', event);
  return { event, delivery };
}

interface BuzzRow {
  id: string;
  group_id: string;
  from_user_id: string;
  to_user_ids: string[];
  pattern: BuzzPattern;
  message: string | null;
  created_at: string;
}

const mapBuzz = (r: BuzzRow): BuzzEvent => ({
  id: r.id,
  groupId: r.group_id,
  fromUserId: r.from_user_id,
  toUserIds: r.to_user_ids,
  pattern: r.pattern,
  message: r.message,
  createdAt: r.created_at,
});

/**
 * Realtime stream of buzzes addressed to me in the given groups (foreground path; the push covers
 * background). Vibration is played for you; the callback lets the UI show the speech bubble.
 */
export function subscribeToIncomingBuzzes(
  groupIds: string[],
  myUserId: string,
  onBuzz: (event: BuzzEvent) => void,
  options: { vibrate?: boolean } = {},
): () => void {
  const vibrate = options.vibrate ?? true;
  const deliver = (event: BuzzEvent) => {
    if (event.fromUserId === myUserId || !event.toUserIds.includes(myUserId)) return;
    if (!groupIds.includes(event.groupId)) return;
    void claimBuzzOnce(event.id).then((unseen) => {
      if (!unseen) return;
      if (vibrate) void playBuzzFeedback(event.pattern);
      onBuzz(event);
    });
  };

  if (!isSupabaseConfigured()) {
    // Demo Mode: buzzes "sent" locally loop back only if addressed to me (never, by design) — but the
    // UI can still call `simulateIncomingBuzz` to preview the reaction.
    return demoBus.subscribe((e) => {
      if (e.kind === 'buzz') deliver(e.payload as BuzzEvent);
    });
  }

  const unsubs = groupIds.map((gid) =>
    subscribeToTable<BuzzRow>('buzzes', `group_id=eq.${gid}`, (change) => deliver(mapBuzz(change.new)), 'INSERT'),
  );
  return () => unsubs.forEach((u) => u());
}

/** Catch up any incoming buzzes created while the app was backgrounded or offline. */
export async function fetchRecentBuzzes(groupIds: string[], sinceIso: string): Promise<BuzzEvent[]> {
  if (!isSupabaseConfigured() || groupIds.length === 0) return [];
  const { data, error } = await getSupabase()
    .from('buzzes')
    .select('id, group_id, from_user_id, to_user_ids, pattern, message, created_at')
    .in('group_id', groupIds)
    .gt('created_at', sinceIso)
    .order('created_at', { ascending: true })
    .limit(10);
  if (error || !data) return [];
  return (data as BuzzRow[]).map(mapBuzz);
}

/** Demo Mode helper: fake an incoming buzz from `fromUserId` so the UI/bubble reaction can be previewed. */
export async function simulateIncomingBuzz(groupId: string, fromUserId: string, pattern: BuzzPattern = 'double'): Promise<BuzzEvent> {
  const me = await getCurrentUserId();
  const event: BuzzEvent = {
    id: generateId(),
    groupId,
    fromUserId,
    toUserIds: me ? [me] : [],
    pattern,
    message: null,
    createdAt: new Date().toISOString(),
  };
  demoBus.emit({ kind: 'buzz', payload: event });
  return event;
}
