import {
  createEmitter,
  demoBus,
  generateId,
  getSupabase,
  isSupabaseConfigured,
  readJSON,
  subscribeToTable,
  writeJSON,
} from '../config/supabase';
import type { PlaceEvent, SavedPlace } from '../types/models';
import { getCurrentUserId } from './authService';
import { fetchGroupMembers } from './groupService';
import { registerGeofences } from './locationService';
import { showLocalNotification } from './notificationService';
import { submitMutation } from './offlineQueueService';

// -----------------------------------------------------------------------------
// Constants / pure helpers
// -----------------------------------------------------------------------------
export const MIN_RADIUS_METERS = 50;
export const MAX_RADIUS_METERS = 500;
export const DEFAULT_RADIUS_METERS = 150;

export interface PlacePreset {
  key: 'home' | 'work' | 'school';
  name: string;
  icon: string;
}

export const PLACE_PRESETS: PlacePreset[] = [
  { key: 'home', name: 'Home', icon: '🏠' },
  { key: 'work', name: 'Work', icon: '💼' },
  { key: 'school', name: 'School', icon: '🎒' },
];

export function clampRadius(radius: number): number {
  if (!Number.isFinite(radius)) return DEFAULT_RADIUS_METERS;
  return Math.max(MIN_RADIUS_METERS, Math.min(MAX_RADIUS_METERS, Math.round(radius)));
}

export function describePlaceEvent(event: Pick<PlaceEvent, 'eventType'>, actorName: string, placeName: string): string {
  return event.eventType === 'enter' ? `${actorName} arrived at ${placeName}` : `${actorName} left ${placeName}`;
}

// -----------------------------------------------------------------------------
// Row mapping
// -----------------------------------------------------------------------------
interface PlaceRow {
  id: string;
  group_id: string;
  name: string;
  icon: string;
  lat: number;
  lng: number;
  radius_meters: number;
  alerts_enabled: boolean;
  created_by: string;
  created_at: string;
}
interface PlaceEventRow {
  id: string;
  place_id: string;
  group_id: string;
  user_id: string;
  event_type: 'enter' | 'exit';
  created_at: string;
}
const PLACE_COLUMNS = 'id, group_id, name, icon, lat, lng, radius_meters, alerts_enabled, created_by, created_at';
const EVENT_COLUMNS = 'id, place_id, group_id, user_id, event_type, created_at';

const mapPlace = (r: PlaceRow): SavedPlace => ({
  id: r.id,
  groupId: r.group_id,
  name: r.name,
  icon: r.icon,
  lat: r.lat,
  lng: r.lng,
  radiusMeters: r.radius_meters,
  alertsEnabled: r.alerts_enabled,
  createdBy: r.created_by,
  createdAt: r.created_at,
});
const mapEvent = (r: PlaceEventRow): PlaceEvent => ({
  id: r.id,
  placeId: r.place_id,
  groupId: r.group_id,
  userId: r.user_id,
  eventType: r.event_type,
  createdAt: r.created_at,
});

// -----------------------------------------------------------------------------
// Demo store
// -----------------------------------------------------------------------------
const KEY_DEMO_PLACES = 'demo.places';
const KEY_DEMO_EVENTS = 'demo.placeEvents';
const demoPlacesChanged = createEmitter<{ groupId: string }>();
const demoEventAdded = createEmitter<PlaceEvent>();

// Demo Mode: persist every "sent" place event locally so the activity feed has data.
demoBus.subscribe((e) => {
  if (e.kind !== 'place_event' || isSupabaseConfigured()) return;
  const event = e.payload as PlaceEvent;
  void readJSON<PlaceEvent[]>(KEY_DEMO_EVENTS, []).then(async (events) => {
    await writeJSON(KEY_DEMO_EVENTS, [event, ...events].slice(0, 100));
    demoEventAdded.emit(event);
  });
});

// -----------------------------------------------------------------------------
// Places CRUD
// -----------------------------------------------------------------------------
export async function fetchPlaces(groupId: string): Promise<SavedPlace[]> {
  if (!isSupabaseConfigured()) {
    return (await readJSON<SavedPlace[]>(KEY_DEMO_PLACES, [])).filter((p) => p.groupId === groupId);
  }
  const { data, error } = await getSupabase()
    .from('places')
    .select(PLACE_COLUMNS)
    .eq('group_id', groupId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return ((data ?? []) as PlaceRow[]).map(mapPlace);
}

export interface NewPlaceInput {
  groupId: string;
  name: string;
  icon?: string;
  lat: number;
  lng: number;
  radiusMeters?: number;
  alertsEnabled?: boolean;
}

export async function createPlace(input: NewPlaceInput): Promise<SavedPlace> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error('Not signed in');
  const name = input.name.trim().slice(0, 60);
  if (!name) throw new Error('Give your place a name');

  const place: SavedPlace = {
    id: generateId(),
    groupId: input.groupId,
    name,
    icon: input.icon ?? '📍',
    lat: input.lat,
    lng: input.lng,
    radiusMeters: clampRadius(input.radiusMeters ?? DEFAULT_RADIUS_METERS),
    alertsEnabled: input.alertsEnabled ?? true,
    createdBy: userId,
    createdAt: new Date().toISOString(),
  };

  if (!isSupabaseConfigured()) {
    const all = await readJSON<SavedPlace[]>(KEY_DEMO_PLACES, []);
    await writeJSON(KEY_DEMO_PLACES, [...all, place]);
    demoPlacesChanged.emit({ groupId: place.groupId });
    return place;
  }
  const { data, error } = await getSupabase()
    .from('places')
    .insert({
      id: place.id,
      group_id: place.groupId,
      name: place.name,
      icon: place.icon,
      lat: place.lat,
      lng: place.lng,
      radius_meters: place.radiusMeters,
      alerts_enabled: place.alertsEnabled,
      created_by: userId,
    })
    .select(PLACE_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return mapPlace(data as unknown as PlaceRow);
}

export type PlacePatch = Partial<Pick<SavedPlace, 'name' | 'icon' | 'lat' | 'lng' | 'radiusMeters' | 'alertsEnabled'>>;

export async function updatePlace(place: SavedPlace, patch: PlacePatch): Promise<SavedPlace> {
  const next: SavedPlace = {
    ...place,
    ...patch,
    name: (patch.name ?? place.name).trim().slice(0, 60) || place.name,
    radiusMeters: clampRadius(patch.radiusMeters ?? place.radiusMeters),
  };
  if (!isSupabaseConfigured()) {
    const all = await readJSON<SavedPlace[]>(KEY_DEMO_PLACES, []);
    await writeJSON(KEY_DEMO_PLACES, all.map((p) => (p.id === place.id ? next : p)));
    demoPlacesChanged.emit({ groupId: place.groupId });
    return next;
  }
  const { error } = await getSupabase()
    .from('places')
    .update({
      name: next.name,
      icon: next.icon,
      lat: next.lat,
      lng: next.lng,
      radius_meters: next.radiusMeters,
      alerts_enabled: next.alertsEnabled,
    })
    .eq('id', place.id);
  if (error) throw new Error(error.message);
  return next;
}

export async function deletePlace(place: Pick<SavedPlace, 'id' | 'groupId'>): Promise<void> {
  if (!isSupabaseConfigured()) {
    const all = await readJSON<SavedPlace[]>(KEY_DEMO_PLACES, []);
    await writeJSON(KEY_DEMO_PLACES, all.filter((p) => p.id !== place.id));
    demoPlacesChanged.emit({ groupId: place.groupId });
    return;
  }
  const { error } = await getSupabase().from('places').delete().eq('id', place.id);
  if (error) throw new Error(error.message);
}

/** Live updates: callback receives the full, fresh list of places for the group. */
export function subscribeToPlaces(groupId: string, onChange: (places: SavedPlace[]) => void): () => void {
  const refresh = () => {
    fetchPlaces(groupId).then(onChange).catch((e) => console.warn('[placesService] refresh failed', e));
  };
  if (!isSupabaseConfigured()) {
    return demoPlacesChanged.subscribe((e) => {
      if (e.groupId === groupId) refresh();
    });
  }
  return subscribeToTable('places', `group_id=eq.${groupId}`, refresh);
}

// -----------------------------------------------------------------------------
// Place events
// -----------------------------------------------------------------------------
export async function fetchPlaceEvents(groupId: string, limit = 30): Promise<PlaceEvent[]> {
  if (!isSupabaseConfigured()) {
    return (await readJSON<PlaceEvent[]>(KEY_DEMO_EVENTS, [])).filter((e) => e.groupId === groupId).slice(0, limit);
  }
  const { data, error } = await getSupabase()
    .from('place_events')
    .select(EVENT_COLUMNS)
    .eq('group_id', groupId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return ((data ?? []) as PlaceEventRow[]).map(mapEvent);
}

/** Record that I entered / left a place (queued offline). Geofencing does this automatically. */
export async function recordPlaceEvent(place: Pick<SavedPlace, 'id' | 'groupId'>, eventType: PlaceEvent['eventType']): Promise<PlaceEvent> {
  const userId = await getCurrentUserId();
  if (!userId) throw new Error('Not signed in');
  const event: PlaceEvent = {
    id: generateId(),
    placeId: place.id,
    groupId: place.groupId,
    userId,
    eventType,
    createdAt: new Date().toISOString(),
  };
  await submitMutation('place_event', event);
  return event;
}

/** Stream of new enter/exit events in a group (anyone's, including mine). */
export function subscribeToPlaceEvents(groupId: string, onEvent: (event: PlaceEvent) => void): () => void {
  if (!isSupabaseConfigured()) {
    return demoEventAdded.subscribe((e) => {
      if (e.groupId === groupId) onEvent(e);
    });
  }
  return subscribeToTable<PlaceEventRow>('place_events', `group_id=eq.${groupId}`, (c) => onEvent(mapEvent(c.new)), 'INSERT');
}

/**
 * Foreground alerts: show a local "places-alerts" notification when someone ELSE enters/leaves a place
 * with alerts enabled. Returns a stop function.
 */
export function startPlaceAlerts(groupIds: string[], myUserId: string): () => void {
  const places = new Map<string, SavedPlace>();
  const names = new Map<string, string>();
  const unsubs: Array<() => void> = [];

  groupIds.forEach((gid) => {
    fetchPlaces(gid).then((list) => list.forEach((p) => places.set(p.id, p))).catch(() => undefined);
    fetchGroupMembers(gid)
      .then((ms) => ms.forEach((m) => names.set(m.userId, m.profile?.displayName ?? 'Someone')))
      .catch(() => undefined);
    unsubs.push(
      subscribeToPlaces(gid, (list) => {
        // Remove deleted places for this group before inserting fresh ones
        for (const [id, p] of Array.from(places.entries())) {
          if (p.groupId === gid) places.delete(id);
        }
        list.forEach((p) => places.set(p.id, p));
      }),
    );
    unsubs.push(
      subscribeToPlaceEvents(gid, (event) => {
        if (event.userId === myUserId) return;
        const place = places.get(event.placeId);
        if (!place || !place.alertsEnabled) return;
        const text = describePlaceEvent(event, names.get(event.userId) ?? 'Someone', place.name);
        void showLocalNotification(`${place.icon} ${place.name}`, text, 'placesAlerts');
      }),
    );
  });
  return () => unsubs.forEach((u) => u());
}

// -----------------------------------------------------------------------------
// Geofences
// -----------------------------------------------------------------------------
/** Register OS geofences for every alert-enabled place in the given groups. Returns the count registered. */
export async function syncGeofences(groupIds: string[]): Promise<number> {
  const lists = await Promise.all(groupIds.map((g) => fetchPlaces(g).catch(() => [] as SavedPlace[])));
  return registerGeofences(lists.flat());
}
