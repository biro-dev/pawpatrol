import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim();
const SUPABASE_ANON_KEY = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();

/**
 * True when real Supabase credentials are present. When false the whole app runs in
 * local Demo Mode (services fall back to AsyncStorage / in-memory data).
 */
export function isSupabaseConfigured(): boolean {
  return (
    SUPABASE_URL.length > 0 &&
    SUPABASE_ANON_KEY.length > 0 &&
    /^https?:\/\//i.test(SUPABASE_URL) &&
    !SUPABASE_URL.includes('your-project') &&
    !SUPABASE_ANON_KEY.includes('your-anon-key')
  );
}

/** Inverse of `isSupabaseConfigured()` — handy for UI badges ("Demo Mode"). */
export function isDemoMode(): boolean {
  return !isSupabaseConfigured();
}

/** The shared client, or `null` in Demo Mode. */
export const supabase: SupabaseClient | null = isSupabaseConfigured()
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        storage: AsyncStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
      realtime: { params: { eventsPerSecond: 10 } },
    })
  : null;

/** Returns the client or throws — use only on code paths guarded by `isSupabaseConfigured()`. */
export function getSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error('Supabase is not configured (Demo Mode). Set EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY.');
  }
  return supabase;
}

// Keep tokens fresh only while the app is in the foreground (recommended for RN).
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}

// -----------------------------------------------------------------------------
// Small shared helpers used by every service (kept here so services stay decoupled)
// -----------------------------------------------------------------------------

/** AsyncStorage key namespace. */
export const STORAGE_PREFIX = 'pawping.';

export async function readJSON<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function writeJSON<T>(key: string, value: T): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage full / unavailable — non-fatal.
  }
}

export async function removeKey(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    // ignore
  }
}

/** RFC4122-ish v4 UUID (Postgres `uuid` compatible) without needing crypto polyfills. */
export function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export type Listener<T> = (value: T) => void;

export interface Emitter<T> {
  emit(value: T): void;
  subscribe(listener: Listener<T>): () => void;
  listenerCount(): number;
}

export function createEmitter<T>(): Emitter<T> {
  const listeners = new Set<Listener<T>>();
  return {
    emit(value: T) {
      listeners.forEach((l) => {
        try {
          l(value);
        } catch (err) {
          console.warn('[emitter] listener threw', err);
        }
      });
    },
    subscribe(listener: Listener<T>) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    listenerCount: () => listeners.size,
  };
}

/** Demo-mode event bus: mutations "sent" while in Demo Mode are broadcast here. */
export type DemoEvent =
  | { kind: 'location'; payload: unknown }
  | { kind: 'status'; payload: unknown }
  | { kind: 'buzz'; payload: unknown }
  | { kind: 'place_event'; payload: unknown };

export const demoBus: Emitter<DemoEvent> = createEmitter<DemoEvent>();

// -----------------------------------------------------------------------------
// Realtime helper
// -----------------------------------------------------------------------------
export interface TableChange<Row = Record<string, any>> {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  new: Row;
  old: Partial<Row>;
}

/**
 * Subscribe to Postgres changes on `public.<table>` (optionally filtered, e.g. `group_id=eq.<id>`).
 * Returns an unsubscribe function. No-op in Demo Mode.
 */
export function subscribeToTable<Row = Record<string, any>>(
  table: string,
  filter: string | undefined,
  handler: (change: TableChange<Row>) => void,
  event: 'INSERT' | 'UPDATE' | 'DELETE' | '*' = '*',
): () => void {
  const sb = supabase;
  if (!sb) return () => undefined;
  const name = `rt:${table}:${filter ?? 'all'}:${generateId().slice(0, 8)}`;
  const channel = sb
    .channel(name)
    .on(
      'postgres_changes' as never,
      { event, schema: 'public', table, ...(filter ? { filter } : {}) } as never,
      ((payload: any) => {
        handler({ eventType: payload.eventType, new: payload.new as Row, old: payload.old as Partial<Row> });
      }) as never,
    )
    .subscribe();
  return () => {
    void sb.removeChannel(channel);
  };
}
