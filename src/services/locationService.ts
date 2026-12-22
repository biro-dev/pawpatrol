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
import {
  buildGoogleMapsDirectionsUrl,
  formatDistance as formatDistanceUtil,
  haversineDistanceMeters,
} from '../utils/geo';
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
const KEY_GEOFENCE_RECENT = 'location.geofenceRecent';
const SPEED_WINDOW_MS = 30_000;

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
  return haversineDistanceMeters({ lat: aLat, lng: aLng }, { lat: bLat, lng: bLng });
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
  return formatDistanceUtil(meters, unit);
}

/** Google Maps turn-by-turn directions URL (open with `Linking.openURL`). */
export function buildDirectionsUrl(destLat: number, destLng: number): string {
  return buildGoogleMapsDirectionsUrl(destLat, destLng);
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
let publishInFlight = false;
const recentSpeeds: Array<{ speedMps: number; timestamp: number }> = [];
let geofenceSyncChain: Promise<number> = Promise.resolve(0);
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
function pruneRecentSpeeds(nowMs: number): number[] {
  while (recentSpeeds.length > 0 && nowMs - recentSpeeds[0].timestamp > SPEED_WINDOW_MS) {
    recentSpeeds.shift();
  }
  return recentSpeeds.map((s) => s.speedMps);
}

/** Publish a sample to the given groups (queued automatically while offline). */
export async function publishLocation(groupIds: string[], sample: LocationSample): Promise<LocationSnapshot[]> {
  const userId = await getCurrentUserId();
  if (!userId || groupIds.length === 0) return [];
  const [battery, deviceActivity] = await Promise.all([
    getBatterySnapshot(),
    FloatingAvatarBridge.getDeviceActivity(),
  ]);
  const validSpeeds = pruneRecentSpeeds(sample.timestamp);
  const smoothedSpeed =
    validSpeeds.length > 0 ? smoothSpeed(validSpeeds) : sample.speedMps;
  const movementState = classifyMovement(smoothedSpeed, {
    accuracy: sample.accuracy,
    deviceActivity,
  });
  if (
    movementState === 'walking' ||
    movementState === 'running' ||
    movementState === 'driving'
  ) {
    FloatingAvatarBridge.notifyGpsMoving();
  }
  // Always use wall-clock publish time so cached Android GPS fixes never make the user appear stale/sleeping
  const updatedAt = new Date().toISOString();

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
  pruneRecentSpeeds(sample.timestamp);
  if (sample.speedMps != null && Number.isFinite(sample.speedMps) && sample.speedMps >= 0 && sample.accuracy <= 45) {
    recentSpeeds.push({ speedMps: sample.speedMps, timestamp: sample.timestamp });
    if (recentSpeeds.length > 4) recentSpeeds.shift();
  }
  myLocationEmitter.emit(sample);
  if (publishInFlight) return false;
  if (!force && !shouldPublishLocation(lastPublished, sample)) return false;
  publishInFlight = true;
  const prevPublished = lastPublished;
  lastPublished = sample;
  try {
    const targets = await getTrackingTargets();
    if (targets.length === 0) {
      lastPublished = prevPublished;
      return false;
    }
    await publishLocation(targets.map((t) => t.groupId), sample);
    return true;
  } catch (err) {
    lastPublished = prevPublished;
    console.warn('[locationService] handleLocationFix failed:', err);
    return false;
  } finally {
    publishInFlight = false;
  }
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
    const now = Date.now();
    if (lastKnown && (!lastPublished || now - lastPublished.timestamp >= MIN_INTERVAL_MS)) {
      // Zero speed on stationary heartbeat so stale driving/walking speeds never stick indoors
      const stationarySample: LocationSample = {
        ...lastKnown,
        speedMps: now - lastKnown.timestamp >= MIN_INTERVAL_MS ? 0 : lastKnown.speedMps,
        timestamp: now,
      };
      void handleLocationFix(stationarySample, true);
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
  try {
    if (error) {
      console.warn('[locationService] background task error', error.message);
      return;
    }
    const locations = data?.locations;
    if (!locations || locations.length === 0) return;
    await handleLocationFix(toSample(locations[locations.length - 1]));
  } catch (err) {
    console.warn('[locationService] background task exception:', err);
  }
});

export async function startBackgroundTracking(): Promise<boolean> {
  const perms = await requestLocationPermissions(true);
  if (!perms.foreground || !perms.background) return false;
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)) return true;
  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
    accuracy: Location.Accuracy.Balanced,
    // distanceInterval: 0 allows periodic stationary updates (sleeping/gaming/battery) in background
    distanceInterval: 0,
    timeInterval: 60_000,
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
    try {
      if (error || !data) return;
      const placeId = data.region.identifier;
      if (!placeId) return;
      const eventType: PlaceEvent['eventType'] = data.eventType === Location.GeofencingEventType.Enter ? 'enter' : 'exit';

      const dedupeKey = `${placeId}:${eventType}`;
      const nowMs = Date.now();
      const persistedRecent = await readJSON<Record<string, number>>(KEY_GEOFENCE_RECENT, {});
      const lastFired = Math.max(recentGeofenceEvents.get(dedupeKey) ?? 0, persistedRecent[dedupeKey] ?? 0);
      if (nowMs - lastFired < GEOFENCE_DEBOUNCE_MS) return;

      const [meta, userId, targets] = await Promise.all([
        readJSON<GeofenceMeta>(KEY_GEOFENCE_META, {}),
        getCurrentUserId(),
        getTrackingTargets(),
      ]);
      const info = meta[placeId];
      if (!info || !userId) return;
      // Privacy guard: never upload place arrival/departure if sharing is paused for this group
      if (!targets.some((t) => t.groupId === info.groupId)) return;

      recentGeofenceEvents.set(dedupeKey, nowMs);
      persistedRecent[dedupeKey] = nowMs;
      await writeJSON(KEY_GEOFENCE_RECENT, persistedRecent);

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
    } catch (err) {
      console.warn('[locationService] geofence task exception:', err);
    }
  },
);

/**
 * Replace the registered geofences with the given places (only those with alerts enabled; max 100).
 * Needs background location permission. Serialized to prevent stop/start races. Pass `[]` to clear.
 */
export function registerGeofences(places: SavedPlace[]): Promise<number> {
  const run = async (): Promise<number> => {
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
  };
  geofenceSyncChain = geofenceSyncChain.then(run, run);
  return geofenceSyncChain;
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
  const realtimeTouched = new Set<string>();
  const flush = () => onChange(Array.from(byUser.values()));
  let active = true;

  fetchGroupLocations(groupId)
    .then((rows) => {
      if (!active) return;
      rows.forEach((r) => {
        if (realtimeTouched.has(r.userId)) return;
        const existing = byUser.get(r.userId);
        if (existing && Date.parse(existing.updatedAt) >= Date.parse(r.updatedAt)) return;
        byUser.set(r.userId, r);
      });
      flush();
    })
    .catch((e) => console.warn('[locationService] initial fetch failed', e));

  const unsubscribe = subscribeToTable<LocationRow>('locations', `group_id=eq.${groupId}`, (change) => {
    if (change.eventType === 'DELETE') {
      if (change.old.user_id) {
        realtimeTouched.add(change.old.user_id);
        byUser.delete(change.old.user_id);
      }
    } else {
      realtimeTouched.add(change.new.user_id);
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
