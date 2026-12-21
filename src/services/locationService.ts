import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import {
  createEmitter,
  generateId,
  getSupabase,
  isSupabaseConfigured,
  readJSON,
  subscribeToTable,
  writeJSON,
} from '../config/supabase';
import type {
  GroupType,
  LocationSnapshot,
  MovementState,
  PlaceEvent,
  SavedPlace,
} from '../types/models';
import { getBatterySnapshot } from './batteryService';
import { getCurrentUserId } from './authService';
import { fetchGroupMembers } from './groupService';
import { submitMutation } from './offlineQueueService';
import { classifyMovement, smoothSpeed } from '../utils/movement';
import { FloatingAvatarBridge } from '../native/FloatingAvatarBridge';

export { classifyMovement };

// -----------------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------------
export const LOCATION_TASK_NAME = 'pawping-background-location';
export const GEOFENCE_TASK_NAME = 'pawping-geofencing';

/** Publish when the user moved at least this far… */
export const MIN_DISTANCE_METERS = 15;
/** …or when this much time passed since the last publish. */
export const MIN_INTERVAL_MS = 15_000;
/** Distance at which the "partner is nearby" speech bubble fires (~1 km). */
export const PROXIMITY_THRESHOLD_METERS = 1000;
const MAX_GEOFENCES = 100; // Android hard limit
const GEOFENCE_DEBOUNCE_MS = 60_000;

const KEY_TARGETS = 'location.targets';
const KEY_GEOFENCE_META = 'location.geofenceMeta';

export interface TrackingTarget {
  groupId: string;
  type: GroupType;
}

export interface LocationSample {
  lat: number;
  lng: number;
  accuracy: number;
  speedMps: number | null;
  timestamp: number;
}

// -----------------------------------------------------------------------------
// Pure helpers (exported for tests)
// -----------------------------------------------------------------------------
export function haversineMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Throttle rule: distance >= 15 m OR interval >= 15 s since the previous publish. */
export function shouldPublishLocation(
  prev: Pick<LocationSample, 'lat' | 'lng' | 'timestamp'> | null,
  next: Pick<LocationSample, 'lat' | 'lng' | 'timestamp'>,
): boolean {
  if (!prev) return true;
  if (next.timestamp - prev.timestamp >= MIN_INTERVAL_MS) return true;
  return haversineMeters(prev.lat, prev.lng, next.lat, next.lng) >= MIN_DISTANCE_METERS;
}

/** Detect a proximity threshold crossing between two consecutive distance readings. */
export function checkProximityCrossing(
  prevMeters: number | null,
  nextMeters: number,
  threshold = PROXIMITY_THRESHOLD_METERS,
): 'entered' | 'left' | null {
  if (prevMeters == null) return nextMeters <= threshold ? 'entered' : null;
  if (prevMeters > threshold && nextMeters <= threshold) return 'entered';
  if (prevMeters <= threshold && nextMeters > threshold) return 'left';
  return null;
}

export function formatDistance(meters: number, unit: 'km' | 'mi' = 'km'): string {
  if (unit === 'mi') {
    const miles = meters / 1609.344;
    return miles < 0.1 ? `${Math.round(meters * 3.28084)} ft` : `${miles.toFixed(miles < 10 ? 1 : 0)} mi`;
  }
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}

/** Google Maps turn-by-turn directions URL (open with `Linking.openURL`). */
export function buildDirectionsUrl(destLat: number, destLng: number, mode: 'driving' | 'walking' | 'transit' = 'driving'): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${destLat},${destLng}&travelmode=${mode}`;
}

// -----------------------------------------------------------------------------
// Row mapping
// -----------------------------------------------------------------------------
interface LocationRow {
  group_id: string;
  user_id: string;
  lat: number;
  lng: number;
  accuracy: number;
  speed_mps: number | null;
  movement_state: MovementState;
  battery_level: number;
  is_charging: boolean;
  updated_at: string;
}
const LOCATION_COLUMNS = 'group_id, user_id, lat, lng, accuracy, speed_mps, movement_state, battery_level, is_charging, updated_at';

const mapLocation = (r: LocationRow): LocationSnapshot => ({
  groupId: r.group_id,
  userId: r.user_id,
  lat: r.lat,
  lng: r.lng,
  accuracy: r.accuracy,
  speedMps: r.speed_mps,
  movementState: r.movement_state,
  batteryLevel: r.battery_level,
  isCharging: r.is_charging,
  updatedAt: r.updated_at,
});

// -----------------------------------------------------------------------------
// Local state
// -----------------------------------------------------------------------------
let lastPublished: LocationSample | null = null;
let lastKnown: LocationSample | null = null;
const recentSpeeds: number[] = [];
const myLocationEmitter = createEmitter<LocationSample>();
const placeEventEmitter = createEmitter<PlaceEvent>();

export function getLastKnownSample(): LocationSample | null {
  return lastKnown;
}

/** Foreground listener for my own (unthrottled) GPS fixes — e.g. to centre the map on "Me". */
export function subscribeToMyLocation(listener: (sample: LocationSample) => void): () => void {
  if (lastKnown) listener(lastKnown);
  return myLocationEmitter.subscribe(listener);
}

/** Foreground listener for geofence enter/exit events recorded on this device. */
export function subscribeToLocalPlaceEvents(listener: (event: PlaceEvent) => void): () => void {
  return placeEventEmitter.subscribe(listener);
}

function toSample(loc: Location.LocationObject): LocationSample {
  return {
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    accuracy: loc.coords.accuracy ?? 0,
    speedMps: loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed : null,
    timestamp: loc.timestamp,
  };
}

// -----------------------------------------------------------------------------
// Targets: which groups receive my location (already filtered by the Pause Sharing toggles)
// -----------------------------------------------------------------------------
/**
 * Tell the tracker which groups to publish to. Pass only groups that are NOT paused,
 * e.g. omit the partner group when "Pause sharing with partner" is on. Persisted so the
 * headless background task can read it.
 */
export async function setTrackingTargets(targets: TrackingTarget[]): Promise<void> {
  await writeJSON(KEY_TARGETS, targets);
}

export async function getTrackingTargets(): Promise<TrackingTarget[]> {
  return readJSON<TrackingTarget[]>(KEY_TARGETS, []);
}

// -----------------------------------------------------------------------------
// Publishing
// -----------------------------------------------------------------------------
/** Publish a sample to the given groups (queued automatically while offline). */
export async function publishLocation(groupIds: string[], sample: LocationSample): Promise<LocationSnapshot[]> {
  const userId = await getCurrentUserId();
  if (!userId || groupIds.length === 0) return [];
  const [battery, deviceActivity] = await Promise.all([
    getBatterySnapshot(),
    FloatingAvatarBridge.getDeviceActivity(),
  ]);
  const smoothedSpeed =
    recentSpeeds.length > 0 ? smoothSpeed(recentSpeeds) : sample.speedMps;
  const movementState = classifyMovement(smoothedSpeed, {
    accuracy: sample.accuracy,
    deviceActivity,
  });
  const updatedAt = new Date(sample.timestamp).toISOString();

  const snapshots: LocationSnapshot[] = groupIds.map((groupId) => ({
    groupId,
    userId,
    lat: sample.lat,
    lng: sample.lng,
    accuracy: sample.accuracy,
    speedMps: smoothedSpeed ?? sample.speedMps,
    movementState,
    batteryLevel: battery.level,
    isCharging: battery.isCharging,
    updatedAt,
  }));
  await Promise.all(snapshots.map((s) => submitMutation('location', s)));
  return snapshots;
}

/** Apply throttling and publish to all current targets. Used by foreground + background paths. */
export async function handleLocationFix(sample: LocationSample, force = false): Promise<boolean> {
  lastKnown = sample;
  if (sample.speedMps != null && Number.isFinite(sample.speedMps) && sample.speedMps >= 0 && sample.accuracy <= 45) {
    recentSpeeds.push(sample.speedMps);
    if (recentSpeeds.length > 4) recentSpeeds.shift();
  }
  myLocationEmitter.emit(sample);
  if (!force && !shouldPublishLocation(lastPublished, sample)) return false;
  const targets = await getTrackingTargets();
  if (targets.length === 0) return false;
  lastPublished = sample;
  await publishLocation(targets.map((t) => t.groupId), sample);
  return true;
}

// -----------------------------------------------------------------------------
// Permissions
// -----------------------------------------------------------------------------
export interface LocationPermissionState {
  foreground: boolean;
  background: boolean;
}

export async function getLocationPermissions(): Promise<LocationPermissionState> {
  const [fg, bg] = await Promise.all([Location.getForegroundPermissionsAsync(), Location.getBackgroundPermissionsAsync()]);
  return { foreground: fg.granted, background: bg.granted };
}

/** Ask foreground first, then background ("Allow all the time") on Android. */
export async function requestLocationPermissions(includeBackground = true): Promise<LocationPermissionState> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return { foreground: false, background: false };
  if (!includeBackground) return { foreground: true, background: (await Location.getBackgroundPermissionsAsync()).granted };
  const bg = await Location.requestBackgroundPermissionsAsync();
  return { foreground: true, background: bg.granted };
}

// -----------------------------------------------------------------------------
// Foreground tracking
// -----------------------------------------------------------------------------
/**
 * Watch GPS while the app is open. Fixes are throttled (>=15 m or >=15 s) before publishing and a
 * heartbeat re-publishes every 15 s while stationary. Returns a stop function.
 */
export async function startForegroundTracking(): Promise<() => void> {
  const perms = await requestLocationPermissions(false);
  if (!perms.foreground) throw new Error('Location permission denied');

  const initial = await Location.getLastKnownPositionAsync();
  if (initial) void handleLocationFix(toSample(initial));

  const subscription = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.Balanced, distanceInterval: 5, timeInterval: 3000 },
    (loc) => {
      void handleLocationFix(toSample(loc));
    },
  );

  const heartbeat = setInterval(() => {
    if (lastKnown && (!lastPublished || Date.now() - lastPublished.timestamp >= MIN_INTERVAL_MS)) {
      void handleLocationFix({ ...lastKnown, timestamp: Date.now() }, true);
    }
  }, MIN_INTERVAL_MS);

  return () => {
    subscription.remove();
    clearInterval(heartbeat);
  };
}

// -----------------------------------------------------------------------------
// Background tracking (expo-task-manager) — tasks MUST be defined at module scope
// -----------------------------------------------------------------------------
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.warn('[locationService] background task error', error.message);
    return;
  }
  const locations = data?.locations;
  if (!locations || locations.length === 0) return;
  await handleLocationFix(toSample(locations[locations.length - 1]));
});

export async function startBackgroundTracking(): Promise<boolean> {
  const perms = await requestLocationPermissions(true);
  if (!perms.foreground || !perms.background) return false;
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)) return true;
  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
    accuracy: Location.Accuracy.Balanced,
    distanceInterval: MIN_DISTANCE_METERS,
    timeInterval: MIN_INTERVAL_MS,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'PawPing is sharing your location',
      notificationBody: 'Only with the people you chose. Pause anytime in Settings.',
      notificationColor: '#FF9EBB',
    },
  });
  return true;
}

export async function stopBackgroundTracking(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  }
}

export async function isBackgroundTrackingActive(): Promise<boolean> {
  return Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME).catch(() => false);
}

// -----------------------------------------------------------------------------
// Geofencing (saved places)
// -----------------------------------------------------------------------------
interface GeofenceMeta {
  [placeId: string]: { groupId: string; name: string };
}
const recentGeofenceEvents = new Map<string, number>();

TaskManager.defineTask<{ eventType: Location.GeofencingEventType; region: Location.LocationRegion }>(
  GEOFENCE_TASK_NAME,
  async ({ data, error }) => {
    if (error || !data) return;
    const placeId = data.region.identifier;
    if (!placeId) return;
    const eventType: PlaceEvent['eventType'] = data.eventType === Location.GeofencingEventType.Enter ? 'enter' : 'exit';

    const dedupeKey = `${placeId}:${eventType}`;
    const nowMs = Date.now();
    if (nowMs - (recentGeofenceEvents.get(dedupeKey) ?? 0) < GEOFENCE_DEBOUNCE_MS) return;
    recentGeofenceEvents.set(dedupeKey, nowMs);

    const [meta, userId] = await Promise.all([readJSON<GeofenceMeta>(KEY_GEOFENCE_META, {}), getCurrentUserId()]);
    const info = meta[placeId];
    if (!info || !userId) return;

    const event: PlaceEvent = {
      id: generateId(),
      placeId,
      groupId: info.groupId,
      userId,
      eventType,
      createdAt: new Date().toISOString(),
    };
    placeEventEmitter.emit(event);
    await submitMutation('place_event', event);
  },
);

/**
 * Replace the registered geofences with the given places (only those with alerts enabled; max 100).
 * Needs background location permission. Pass `[]` to clear.
 */
export async function registerGeofences(places: SavedPlace[]): Promise<number> {
  const active = places.filter((p) => p.alertsEnabled).slice(0, MAX_GEOFENCES);
  if (await Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => false)) {
    await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME);
  }
  const meta: GeofenceMeta = {};
  active.forEach((p) => {
    meta[p.id] = { groupId: p.groupId, name: p.name };
  });
  await writeJSON(KEY_GEOFENCE_META, meta);
  if (active.length === 0) return 0;

  const perms = await getLocationPermissions();
  if (!perms.foreground || !perms.background) return 0;

  await Location.startGeofencingAsync(
    GEOFENCE_TASK_NAME,
    active.map((p) => ({
      identifier: p.id,
      latitude: p.lat,
      longitude: p.lng,
      radius: Math.max(50, Math.min(500, p.radiusMeters)),
      notifyOnEnter: true,
      notifyOnExit: true,
    })),
  );
  return active.length;
}

export async function unregisterGeofences(): Promise<void> {
  await registerGeofences([]);
}

// -----------------------------------------------------------------------------
// Reading other members' locations
// -----------------------------------------------------------------------------
export async function fetchGroupLocations(groupId: string): Promise<LocationSnapshot[]> {
  if (!isSupabaseConfigured()) return buildDemoLocations(groupId);
  const { data, error } = await getSupabase().from('locations').select(LOCATION_COLUMNS).eq('group_id', groupId);
  if (error) throw new Error(error.message);
  return ((data ?? []) as LocationRow[]).map(mapLocation);
}

/**
 * Live locations for everyone in a group (including me). Emits the full array on every change.
 * Demo Mode simulates members wandering around your position.
 */
export function subscribeToGroupLocations(groupId: string, onChange: (locations: LocationSnapshot[]) => void): () => void {
  if (!isSupabaseConfigured()) {
    let stopped = false;
    const tick = async () => {
      const locs = await buildDemoLocations(groupId, true);
      if (!stopped) onChange(locs);
    };
    void tick();
    const timer = setInterval(() => void tick(), 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }

  const byUser = new Map<string, LocationSnapshot>();
  const flush = () => onChange(Array.from(byUser.values()));
  let active = true;

  fetchGroupLocations(groupId)
    .then((rows) => {
      if (!active) return;
      rows.forEach((r) => byUser.set(r.userId, r));
      flush();
    })
    .catch((e) => console.warn('[locationService] initial fetch failed', e));

  const unsubscribe = subscribeToTable<LocationRow>('locations', `group_id=eq.${groupId}`, (change) => {
    if (change.eventType === 'DELETE') {
      if (change.old.user_id) byUser.delete(change.old.user_id);
    } else {
      byUser.set(change.new.user_id, mapLocation(change.new));
    }
    flush();
  });
  return () => {
    active = false;
    unsubscribe();
  };
}

// -----------------------------------------------------------------------------
// Demo simulation
// -----------------------------------------------------------------------------
const DEFAULT_DEMO_CENTER = { lat: 37.7749, lng: -122.4194 };
const demoDrift = new Map<string, { dx: number; dy: number; battery: number }>();

async function buildDemoLocations(groupId: string, drift = false): Promise<LocationSnapshot[]> {
  const [members, me] = await Promise.all([fetchGroupMembers(groupId), getCurrentUserId()]);
  const center = lastKnown ?? { ...DEFAULT_DEMO_CENTER, accuracy: 10, speedMps: 0, timestamp: Date.now() };
  const out: LocationSnapshot[] = [];
  members.forEach((m, idx) => {
    const key = `${groupId}:${m.userId}`;
    let state = demoDrift.get(key);
    if (!state) {
      const angle = (idx + 1) * 1.9;
      const dist = 0.004 + 0.003 * ((idx % 3) + 1); // ~0.5–1.3 km
      state = { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist, battery: 90 - idx * 17 };
      demoDrift.set(key, state);
    }
    if (drift && m.userId !== me) {
      state.dx += (Math.random() - 0.5) * 0.0004;
      state.dy += (Math.random() - 0.5) * 0.0004;
      if (Math.random() < 0.1) state.battery = Math.max(3, state.battery - 1);
    }
    const isMe = m.userId === me;
    const demoActivities: MovementState[] = ['walking', 'gaming', 'running', 'sleeping', 'driving'];
    const activity: MovementState = isMe ? 'using_phone' : demoActivities[idx % demoActivities.length];
    const speedFor = activity === 'driving' ? 11.5 : activity === 'running' ? 3.2 : activity === 'walking' ? 1.3 : 0;
    out.push({
      groupId,
      userId: m.userId,
      lat: center.lat + (isMe ? 0 : state.dy),
      lng: center.lng + (isMe ? 0 : state.dx),
      accuracy: 12,
      speedMps: speedFor,
      movementState: activity,
      batteryLevel: isMe ? 100 : Math.round(state.battery),
      isCharging: !isMe && idx % 3 === 1,
      updatedAt: new Date().toISOString(),
    });
  });
  return out;
}
