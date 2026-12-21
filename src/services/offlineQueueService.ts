import NetInfo, { NetInfoState } from '@react-native-community/netinfo';
import {
  createEmitter,
  demoBus,
  getSupabase,
  isSupabaseConfigured,
  readJSON,
  writeJSON,
  generateId,
} from '../config/supabase';
import type {
  BuzzEvent,
  ConnectionStatus,
  LocationSnapshot,
  PlaceEvent,
  UserStatus,
} from '../types/models';

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------
export type MutationKind = 'location' | 'status' | 'status_clear' | 'buzz' | 'place_event';

interface MutationPayloads {
  location: LocationSnapshot;
  status: UserStatus;
  status_clear: { groupId: string; userId: string };
  buzz: BuzzEvent;
  place_event: PlaceEvent;
}

export interface QueuedMutation<K extends MutationKind = MutationKind> {
  id: string;
  kind: K;
  payload: MutationPayloads[K];
  createdAt: number;
  attempts: number;
}

export type SubmitResult = 'sent' | 'queued';

const QUEUE_KEY = 'offline.queue';
const MAX_QUEUE = 200;
const MAX_ATTEMPTS = 8;
/** Buzzes older than this are dropped instead of delivered late (stale pings are confusing). */
const BUZZ_MAX_AGE_MS = 10 * 60 * 1000;

// -----------------------------------------------------------------------------
// State
// -----------------------------------------------------------------------------
let queue: QueuedMutation[] = [];
let loaded = false;
let loadPromise: Promise<void> | null = null;
let flushing = false;
let started = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeNetInfo: (() => void) | null = null;
let status: ConnectionStatus = { isConnected: true, networkType: 'unknown', queuedCount: 0 };

const statusEmitter = createEmitter<ConnectionStatus>();
const flushedEmitter = createEmitter<{ sent: number; remaining: number }>();

// -----------------------------------------------------------------------------
// Pure helpers (exported for tests)
// -----------------------------------------------------------------------------
export function toConnectionStatus(state: Pick<NetInfoState, 'type' | 'isConnected' | 'isInternetReachable'>, queuedCount: number): ConnectionStatus {
  const connected = state.isConnected === true && state.isInternetReachable !== false;
  let networkType: ConnectionStatus['networkType'] = 'unknown';
  if (!connected) networkType = 'none';
  else if (state.type === 'wifi' || state.type === 'ethernet') networkType = 'wifi';
  else if (state.type === 'cellular') networkType = 'cellular';
  return { isConnected: connected, networkType, queuedCount };
}

function isAuthExpiredError(error: { code?: string; message?: string; status?: number } | null | undefined): boolean {
  if (!error) return false;
  if (error.status === 401) return true;
  const code = error.code ?? '';
  if (code === 'PGRST301' || code === 'PGRST302' || code === 'PGRST303') return true;
  const msg = (error.message ?? '').toLowerCase();
  return msg.includes('jwt expired') || msg.includes('invalid jwt');
}

/** Whether a Supabase/PostgREST error is permanent (retrying will never help). */
export function isPermanentError(error: { code?: string; message?: string; status?: number } | null | undefined): boolean {
  if (!error) return false;
  if (isAuthExpiredError(error)) return false;
  const code = error.code ?? '';
  // 23xxx integrity violations, 42501 RLS denied, 22xxx data errors, PGRST client errors (excluding JWT expiry)
  if (/^(23|22|42)/.test(code) || code.startsWith('PGRST')) return true;
  if (
    typeof error.status === 'number' &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 401 &&
    error.status !== 408 &&
    error.status !== 429
  ) {
    return true;
  }
  return false;
}

// -----------------------------------------------------------------------------
// Persistence
// -----------------------------------------------------------------------------
async function loadQueue(): Promise<void> {
  if (loaded) return;
  if (!loadPromise) {
    loadPromise = readJSON<QueuedMutation[]>(QUEUE_KEY, [])
      .then((items) => {
        queue = items;
        loaded = true;
        status = { ...status, queuedCount: queue.length };
      })
      .finally(() => {
        loadPromise = null;
      });
  }
  await loadPromise;
}

async function persistQueue(): Promise<void> {
  status = { ...status, queuedCount: queue.length };
  await writeJSON(QUEUE_KEY, queue);
  statusEmitter.emit(status);
}

// -----------------------------------------------------------------------------
// Executors (real Supabase)
// -----------------------------------------------------------------------------
async function executeOnce(m: QueuedMutation): Promise<{ error: { code?: string; message?: string; status?: number } | null }> {
  const sb = getSupabase();
  switch (m.kind) {
    case 'location': {
      const p = m.payload as LocationSnapshot;
      const { error } = await sb.from('locations').upsert(
        {
          group_id: p.groupId,
          user_id: p.userId,
          lat: p.lat,
          lng: p.lng,
          accuracy: p.accuracy,
          speed_mps: p.speedMps,
          movement_state: p.movementState,
          battery_level: Math.round(p.batteryLevel),
          is_charging: p.isCharging,
          updated_at: p.updatedAt,
        },
        { onConflict: 'group_id,user_id' },
      );
      return { error };
    }
    case 'status': {
      const p = m.payload as UserStatus;
      const { error } = await sb.from('statuses').upsert(
        {
          group_id: p.groupId,
          user_id: p.userId,
          preset_key: p.presetKey,
          emoji: p.emoji,
          message: p.message ? p.message.slice(0, 80) : null,
          expires_at: p.expiresAt,
          updated_at: p.updatedAt,
        },
        { onConflict: 'group_id,user_id' },
      );
      return { error };
    }
    case 'status_clear': {
      const p = m.payload as { groupId: string; userId: string };
      const { error } = await sb
        .from('statuses')
        .delete()
        .eq('group_id', p.groupId)
        .eq('user_id', p.userId);
      return { error };
    }
    case 'buzz': {
      const p = m.payload as BuzzEvent;
      if (Date.now() - m.createdAt > BUZZ_MAX_AGE_MS) return { error: null }; // stale: drop silently
      const { error } = await sb.from('buzzes').insert({
        id: p.id,
        group_id: p.groupId,
        from_user_id: p.fromUserId,
        to_user_ids: p.toUserIds,
        pattern: p.pattern,
        message: p.message ?? null,
        created_at: p.createdAt,
      });
      if (error && error.code === '23505') return { error: null }; // already delivered
      if (!error) {
        // Fire-and-forget: push dispatch (deduped server-side via buzzes.push_sent_at).
        sb.functions.invoke('send-buzz-push', { body: { buzzId: p.id } }).catch(() => undefined);
      }
      return { error };
    }
    case 'place_event': {
      const p = m.payload as PlaceEvent;
      const { error } = await sb.from('place_events').insert({
        id: p.id,
        place_id: p.placeId,
        group_id: p.groupId,
        user_id: p.userId,
        event_type: p.eventType,
        created_at: p.createdAt,
      });
      if (error && error.code === '23505') return { error: null };
      return { error };
    }
  }
}

async function execute(m: QueuedMutation): Promise<{ error: { code?: string; message?: string; status?: number } | null }> {
  const first = await executeOnce(m);
  if (first.error && isAuthExpiredError(first.error)) {
    try {
      const { error: refreshErr } = await getSupabase().auth.refreshSession();
      if (!refreshErr) {
        return await executeOnce(m);
      }
    } catch {
      // fall through and keep queued for retry
    }
  }
  return first;
}

// -----------------------------------------------------------------------------
// Queue operations
// -----------------------------------------------------------------------------
function enqueue<K extends MutationKind>(kind: K, payload: MutationPayloads[K]): void {
  // Location + status/status_clear are "latest wins" per group/user — collapse older entries.
  if (kind === 'location') {
    const p = payload as LocationSnapshot;
    queue = queue.filter((q) => {
      if (q.kind !== 'location') return true;
      const qp = q.payload as LocationSnapshot;
      return !(qp.groupId === p.groupId && qp.userId === p.userId);
    });
  } else if (kind === 'status' || kind === 'status_clear') {
    const p = payload as { groupId: string; userId: string };
    queue = queue.filter((q) => {
      if (q.kind !== 'status' && q.kind !== 'status_clear') return true;
      const qp = q.payload as { groupId: string; userId: string };
      return !(qp.groupId === p.groupId && qp.userId === p.userId);
    });
  }
  queue.push({ id: generateId(), kind, payload, createdAt: Date.now(), attempts: 0 });
  if (queue.length > MAX_QUEUE) queue = queue.slice(queue.length - MAX_QUEUE);
}

function scheduleRetry(attempts: number): void {
  if (retryTimer) return;
  const delayMs = Math.min(30_000, 2000 * Math.pow(2, Math.max(0, attempts - 1)));
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (status.isConnected && queue.length > 0) {
      void flushQueue();
    }
  }, delayMs);
}

/**
 * Send a mutation now if online, otherwise queue it for automatic flush on reconnect.
 * Never throws — network failures simply queue the mutation.
 */
export async function submitMutation<K extends MutationKind>(kind: K, payload: MutationPayloads[K]): Promise<SubmitResult> {
  await loadQueue();

  if (!isSupabaseConfigured()) {
    // Demo Mode: nothing to sync — broadcast locally so previews can react.
    demoBus.emit({ kind, payload } as never);
    return 'sent';
  }

  if (status.isConnected && queue.length === 0) {
    const probe: QueuedMutation<K> = { id: generateId(), kind, payload, createdAt: Date.now(), attempts: 0 };
    try {
      const { error } = await execute(probe as QueuedMutation);
      if (!error) return 'sent';
      if (isPermanentError(error)) {
        console.warn(`[offlineQueue] dropping ${kind}:`, error.message);
        return 'sent';
      }
    } catch {
      // network failure -> fall through to queue
    }
  }

  enqueue(kind, payload);
  await persistQueue();
  if (status.isConnected) void flushQueue(); // earlier items pending -> keep ordering
  return 'queued';
}

/** Flush queued mutations in order. Stops at the first transient (network) failure. */
export async function flushQueue(): Promise<{ sent: number; remaining: number }> {
  await loadQueue();
  if (flushing || !isSupabaseConfigured() || !status.isConnected || queue.length === 0) {
    return { sent: 0, remaining: queue.length };
  }
  flushing = true;
  let sent = 0;
  try {
    while (queue.length > 0 && status.isConnected) {
      const item = queue[0];
      try {
        const { error } = await execute(item);
        if (!error || isPermanentError(error)) {
          if (error) console.warn(`[offlineQueue] discarding ${item.kind}:`, error.message);
          queue.shift();
          sent += error ? 0 : 1;
        } else {
          item.attempts += 1;
          if (item.attempts >= MAX_ATTEMPTS) queue.shift();
          else scheduleRetry(item.attempts);
          break;
        }
      } catch {
        item.attempts += 1;
        if (item.attempts >= MAX_ATTEMPTS) queue.shift();
        else scheduleRetry(item.attempts);
        break;
      }
    }
  } finally {
    flushing = false;
    await persistQueue();
  }
  const result = { sent, remaining: queue.length };
  if (sent > 0) flushedEmitter.emit(result);
  return result;
}

// -----------------------------------------------------------------------------
// Public status API
// -----------------------------------------------------------------------------
export function getConnectionStatus(): ConnectionStatus {
  return status;
}

export function subscribeConnection(listener: (s: ConnectionStatus) => void): () => void {
  listener(status);
  return statusEmitter.subscribe(listener);
}

export function subscribeQueueFlushed(listener: (r: { sent: number; remaining: number }) => void): () => void {
  return flushedEmitter.subscribe(listener);
}

export function getQueuedCount(): number {
  return queue.length;
}

export async function clearQueue(): Promise<void> {
  queue = [];
  await persistQueue();
}

/**
 * Start watching connectivity (Wi-Fi / mobile data / offline) and auto-flush on reconnect.
 * Call once at app start. Returns a stop function. Idempotent.
 */
export async function initOfflineQueue(): Promise<() => void> {
  await loadQueue();
  if (started) return stopOfflineQueue;
  started = true;

  const initial = await NetInfo.fetch();
  status = toConnectionStatus(initial, queue.length);
  statusEmitter.emit(status);

  unsubscribeNetInfo = NetInfo.addEventListener((state) => {
    const wasConnected = status.isConnected;
    status = toConnectionStatus(state, queue.length);
    statusEmitter.emit(status);
    if (status.isConnected && (!wasConnected || queue.length > 0)) {
      void flushQueue();
    }
  });

  if (status.isConnected) void flushQueue();
  return stopOfflineQueue;
}

export function stopOfflineQueue(): void {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  unsubscribeNetInfo?.();
  unsubscribeNetInfo = null;
  started = false;
}
