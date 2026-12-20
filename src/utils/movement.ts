import { DistanceUnit, MovementState } from '../types/models';

const DEFAULT_STALE_THRESHOLD_MS = 5 * 60 * 1_000;
const MPS_TO_KMH = 3.6;
const MPS_TO_MPH = 2.23693629;

/**
 * Smooths speed samples (m/s) using a trimmed average (falling back to median for small sets),
 * ignoring invalid (NaN, Infinity) and negative values.
 */
export function smoothSpeed(samplesMps: number[]): number {
  const valid = samplesMps
    .filter((s) => Number.isFinite(s) && s >= 0)
    .sort((a, b) => a - b);

  if (valid.length === 0) {
    return 0;
  }

  if (valid.length <= 2) {
    const sum = valid.reduce((acc, v) => acc + v, 0);
    return sum / valid.length;
  }

  if (valid.length <= 4) {
    // Median for 3-4 samples to reject single GPS spikes.
    const mid = Math.floor(valid.length / 2);
    if (valid.length % 2 === 1) {
      return valid[mid];
    }
    return (valid[mid - 1] + valid[mid]) / 2;
  }

  // Drop the lowest and highest sample and average the rest.
  const trimmed = valid.slice(1, valid.length - 1);
  const sum = trimmed.reduce((acc, v) => acc + v, 0);
  return sum / trimmed.length;
}

/**
 * Classifies movement state from speed in m/s:
 * - `< 0.5` -> `stationary`
 * - `0.5 .. 2.5` -> `walking`
 * - `> 2.5` -> `driving`
 */
export function classifyMovement(speedMps: number | null): MovementState {
  if (speedMps === null || !Number.isFinite(speedMps) || speedMps < 0.5) {
    return 'stationary';
  }
  if (speedMps <= 2.5) {
    return 'walking';
  }
  return 'driving';
}

/**
 * Formats speed in m/s into `km/h` or `mph`.
 */
export function formatSpeed(
  speedMps: number | null,
  unit: DistanceUnit,
): string {
  const safe =
    speedMps !== null && Number.isFinite(speedMps) && speedMps >= 0
      ? speedMps
      : 0;

  if (unit === 'mi') {
    return `${Math.round(safe * MPS_TO_MPH)} mph`;
  }
  return `${Math.round(safe * MPS_TO_KMH)} km/h`;
}

/**
 * Returns true if the ISO timestamp is invalid or older than `thresholdMs` (default 5 min).
 */
export function isLocationStale(
  updatedAtIso: string,
  nowMs: number = Date.now(),
  thresholdMs: number = DEFAULT_STALE_THRESHOLD_MS,
): boolean {
  const updatedMs = Date.parse(updatedAtIso);
  if (Number.isNaN(updatedMs)) {
    return true;
  }
  return nowMs - updatedMs > thresholdMs;
}
