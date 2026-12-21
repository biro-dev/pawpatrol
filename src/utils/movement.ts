import { DistanceUnit, MovementState } from '../types/models';

const DEFAULT_STALE_THRESHOLD_MS = 5 * 60 * 1_000;
const MPS_TO_KMH = 3.6;
const MPS_TO_MPH = 2.23693629;
const MAX_RELIABLE_ACCURACY_M = 45;

export type DeviceActivityState = 'sleeping' | 'gaming' | 'using_phone';

export interface ClassifyMovementOptions {
  accuracy?: number | null;
  deviceActivity?: DeviceActivityState | null;
}

export interface ActivityMeta {
  state: MovementState;
  icon: string;
  shortLabel: string;
  label: string;
  bg: string;
  border: string;
  textColor: string;
}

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
    const mid = Math.floor(valid.length / 2);
    if (valid.length % 2 === 1) {
      return valid[mid];
    }
    return (valid[mid - 1] + valid[mid]) / 2;
  }

  const trimmed = valid.slice(1, valid.length - 1);
  const sum = trimmed.reduce((acc, v) => acc + v, 0);
  return sum / trimmed.length;
}

/**
 * Classifies live activity from smoothed GPS speed (m/s), GPS accuracy, and native device state:
 * - `> 6.0 m/s` (~21.6 km/h) -> `driving` (In a car)
 * - `2.3 .. 6.0 m/s` (~8.3–21.6 km/h) -> `running`
 * - `0.7 .. 2.3 m/s` (~2.5–8.3 km/h) -> `walking`
 * - `< 0.7 m/s` (or inaccurate indoor GPS > 45m) -> `sleeping` / `gaming` / `using_phone` / `stationary`
 */
export function classifyMovement(
  speedMps: number | null | undefined,
  options?: ClassifyMovementOptions,
): MovementState {
  const accuracy = options?.accuracy;
  const reliableGps =
    accuracy == null || !Number.isFinite(accuracy) || accuracy <= MAX_RELIABLE_ACCURACY_M;
  const safeSpeed =
    reliableGps && speedMps != null && Number.isFinite(speedMps) && speedMps >= 0
      ? speedMps
      : 0;

  if (safeSpeed > 6.0) return 'driving';
  if (safeSpeed >= 2.3) return 'running';
  if (safeSpeed >= 0.7) return 'walking';

  if (options?.deviceActivity) {
    return options.deviceActivity;
  }
  return 'stationary';
}

/**
 * Resolves icon, readable label, and pastel chip colors for any movement/activity state.
 * Automatically treats stale/offline phones as `sleeping` and honors a gaming quick status fallback.
 */
export function getActivityMeta(
  state: MovementState | null | undefined,
  opts?: {
    isStale?: boolean;
    statusPresetKey?: string | null;
    statusEmoji?: string | null;
  },
): ActivityMeta {
  let effective: MovementState = state ?? 'stationary';

  if (opts?.isStale) {
    effective = 'sleeping';
  } else if (
    (effective === 'stationary' || effective === 'using_phone') &&
    (opts?.statusPresetKey === 'gaming' || opts?.statusEmoji === '🎮')
  ) {
    effective = 'gaming';
  }

  switch (effective) {
    case 'driving':
      return {
        state: 'driving',
        icon: '🚗',
        shortLabel: 'In a car',
        label: 'In a car',
        bg: '#E3F2FD',
        border: '#7CC2F7',
        textColor: '#1E6396',
      };
    case 'running':
      return {
        state: 'running',
        icon: '🏃',
        shortLabel: 'Running',
        label: 'Running',
        bg: '#FFE9E0',
        border: '#FF9B71',
        textColor: '#A84820',
      };
    case 'walking':
      return {
        state: 'walking',
        icon: '🚶',
        shortLabel: 'Walking',
        label: 'Walking',
        bg: '#E3F8F1',
        border: '#7ED9C3',
        textColor: '#247560',
      };
    case 'gaming':
      return {
        state: 'gaming',
        icon: '🎮',
        shortLabel: 'Gaming',
        label: 'Playing a game',
        bg: '#EFE8FF',
        border: '#B197FC',
        textColor: '#5B3FA3',
      };
    case 'sleeping':
      return {
        state: 'sleeping',
        icon: '😴',
        shortLabel: 'Sleeping',
        label: 'Sleeping',
        bg: '#ECEBFF',
        border: '#A7A0E0',
        textColor: '#4E478A',
      };
    case 'using_phone':
      return {
        state: 'using_phone',
        icon: '📱',
        shortLabel: 'On phone',
        label: 'Using phone',
        bg: '#FFF6D9',
        border: '#F3C969',
        textColor: '#8B5E00',
      };
    case 'stationary':
    default:
      return {
        state: 'stationary',
        icon: '🛋️',
        shortLabel: 'Chilling',
        label: 'Chilling',
        bg: '#F7F1EE',
        border: '#DCCEC7',
        textColor: '#6A5659',
      };
  }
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
 * Returns true if the ISO timestamp is invalid or older than `thresholdMs` (default 10 min).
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
