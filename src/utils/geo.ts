import { DistanceUnit, MovementState } from '../types/models';

export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_METERS = 6_371_000;
const DEFAULT_GEOFENCE_EXIT_BUFFER_METERS = 20;
const DEFAULT_GEOFENCE_COOLDOWN_MS = 120_000;
const PROXIMITY_ENTER_METERS = 1_000;
const PROXIMITY_EXIT_METERS = 1_200;
const DEFAULT_PROXIMITY_COOLDOWN_MS = 10 * 60 * 1_000;

const WALKING_SPEED_MPS = 1.4; // ~5 km/h
const RUNNING_SPEED_MPS = 3.3; // ~12 km/h
const DRIVING_SPEED_MPS = 11.1; // ~40 km/h
const METERS_PER_YARD = 0.9144;
const METERS_PER_MILE = 1_609.344;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two coordinates using the Haversine formula.
 */
export function haversineDistanceMeters(a: LatLng, b: LatLng): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;

  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(clamped));
}

/**
 * Formats a distance in meters using metric (`m`/`km`) or imperial (`yd`/`mi`) units.
 */
export function formatDistance(meters: number, unit: DistanceUnit): string {
  const safeMeters = Number.isFinite(meters) ? Math.max(0, meters) : 0;

  if (unit === 'mi') {
    const miles = safeMeters / METERS_PER_MILE;
    if (miles >= 0.25) {
      return `${miles.toFixed(1)} mi`;
    }
    const yards = Math.round(safeMeters / METERS_PER_YARD);
    return `${yards} yd`;
  }

  if (safeMeters >= 1_000) {
    return `${(safeMeters / 1_000).toFixed(1)} km`;
  }
  return `${Math.round(safeMeters)} m`;
}

/**
 * Estimates a rough human-readable ETA label from distance and movement state.
 */
export function estimateRoughEta(meters: number, state: MovementState): string {
  const safeMeters = Number.isFinite(meters) ? Math.max(0, meters) : 0;

  if (safeMeters < 50) {
    return 'Right here';
  }

  if (state === 'driving') {
    const minutes = Math.max(1, Math.round(safeMeters / (DRIVING_SPEED_MPS * 60)));
    return `~${minutes} min drive`;
  }

  if (state === 'running') {
    const minutes = Math.max(1, Math.round(safeMeters / (RUNNING_SPEED_MPS * 60)));
    return `~${minutes} min run`;
  }

  // For walking / stationary / phone states, show a walking estimate.
  const minutes = Math.max(1, Math.round(safeMeters / (WALKING_SPEED_MPS * 60)));
  if (minutes >= 120) {
    const hours = Math.round(minutes / 60);
    return `~${hours} hr walk`;
  }
  return `~${minutes} min walk`;
}

/**
 * Builds a Google Maps directions URL targeting the given latitude/longitude.
 */
export function buildGoogleMapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${lat},${lng}`,
  )}`;
}

/**
 * Evaluates a geofence enter/exit transition with exit hysteresis (+20m) and cooldown.
 */
export function evaluateGeofenceTransition(
  prevInside: boolean,
  distanceMeters: number,
  radiusMeters: number,
  lastEventAtMs: number | null,
  nowMs: number,
  cooldownMs: number = DEFAULT_GEOFENCE_COOLDOWN_MS,
): { inside: boolean; event: 'enter' | 'exit' | null } {
  if (!Number.isFinite(distanceMeters) || !Number.isFinite(radiusMeters)) {
    return { inside: prevInside, event: null };
  }

  const isCoolingDown =
    lastEventAtMs !== null && nowMs - lastEventAtMs < cooldownMs;

  if (!prevInside) {
    if (distanceMeters <= radiusMeters) {
      if (isCoolingDown) {
        return { inside: prevInside, event: null };
      }
      return { inside: true, event: 'enter' };
    }
    return { inside: false, event: null };
  }

  // Currently inside: require exiting past radius + hysteresis buffer to prevent GPS bounce.
  const exitThreshold = radiusMeters + DEFAULT_GEOFENCE_EXIT_BUFFER_METERS;
  if (distanceMeters > exitThreshold) {
    if (isCoolingDown) {
      return { inside: prevInside, event: null };
    }
    return { inside: false, event: 'exit' };
  }

  return { inside: true, event: null };
}

/**
 * Evaluates the 1 km proximity alert state:
 * - enters at `<= 1000 m`
 * - resets only when `> 1200 m`
 * - enforces cooldown (default 10 min) between alerts
 */
export function evaluateProximity1Km(
  wasWithin1Km: boolean,
  distanceMeters: number,
  lastAlertAtMs: number | null,
  nowMs: number,
  cooldownMs: number = DEFAULT_PROXIMITY_COOLDOWN_MS,
): { within1Km: boolean; shouldAlert: boolean } {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return { within1Km: wasWithin1Km, shouldAlert: false };
  }

  if (wasWithin1Km) {
    if (distanceMeters > PROXIMITY_EXIT_METERS) {
      return { within1Km: false, shouldAlert: false };
    }
    return { within1Km: true, shouldAlert: false };
  }

  if (distanceMeters <= PROXIMITY_ENTER_METERS) {
    const isCoolingDown =
      lastAlertAtMs !== null && nowMs - lastAlertAtMs < cooldownMs;
    return {
      within1Km: true,
      shouldAlert: !isCoolingDown,
    };
  }

  return { within1Km: false, shouldAlert: false };
}
