import * as Battery from 'expo-battery';
import { createEmitter } from '../config/supabase';

export interface BatterySnapshot {
  /** 0..100 (rounded). Defaults to 100 when the platform can't report a level (e.g. emulator). */
  level: number;
  isCharging: boolean;
}

/** Minimum level delta (percentage points) before a change is reported. */
export const BATTERY_MIN_DELTA = 5;

let last: BatterySnapshot = { level: 100, isCharging: false };
let lastEmitted: BatterySnapshot | null = null;
const emitter = createEmitter<BatterySnapshot>();

/** Report when the level moved >= 5 points OR the charging state flipped. */
export function shouldEmitBattery(prev: BatterySnapshot | null, next: BatterySnapshot, minDelta = BATTERY_MIN_DELTA): boolean {
  if (!prev) return true;
  if (prev.isCharging !== next.isCharging) return true;
  if (Math.abs(prev.level - next.level) >= minDelta) return true;
  return false;
}

export function levelToPercent(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0) return 100; // -1 => unknown
  return Math.max(0, Math.min(100, Math.round(raw * 100)));
}

function isChargingState(state: Battery.BatteryState): boolean {
  return state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL;
}

/** Latest known snapshot without hitting the native module (cheap — safe in hot paths). */
export function getLastBatterySnapshot(): BatterySnapshot {
  return last;
}

/** Read the current battery state from the device. */
export async function getBatterySnapshot(): Promise<BatterySnapshot> {
  try {
    const [rawLevel, state] = await Promise.all([Battery.getBatteryLevelAsync(), Battery.getBatteryStateAsync()]);
    last = { level: levelToPercent(rawLevel), isCharging: isChargingState(state) };
  } catch {
    // keep previous value
  }
  return last;
}

export interface BatteryMonitorOptions {
  /** Called on every *significant* change (>=5% or charging flip), and once at start. */
  onChange?: (snapshot: BatterySnapshot) => void;
  minDelta?: number;
}

/** Start listening to battery changes (throttled). Returns a stop function. */
export async function startBatteryMonitoring(options: BatteryMonitorOptions = {}): Promise<() => void> {
  const minDelta = options.minDelta ?? BATTERY_MIN_DELTA;
  const unsubscribeLocal = options.onChange ? emitter.subscribe(options.onChange) : () => undefined;

  const handle = (next: BatterySnapshot) => {
    last = next;
    if (shouldEmitBattery(lastEmitted, next, minDelta)) {
      lastEmitted = next;
      emitter.emit(next);
    }
  };

  handle(await getBatterySnapshot());

  let levelSub: { remove(): void } | null = null;
  let stateSub: { remove(): void } | null = null;
  try {
    levelSub = Battery.addBatteryLevelListener(({ batteryLevel }) => {
      handle({ level: levelToPercent(batteryLevel), isCharging: last.isCharging });
    });
    stateSub = Battery.addBatteryStateListener(({ batteryState }) => {
      handle({ level: last.level, isCharging: isChargingState(batteryState) });
    });
  } catch (err) {
    console.warn('[batteryService] listeners unavailable', err);
  }

  return () => {
    levelSub?.remove();
    stateSub?.remove();
    unsubscribeLocal();
  };
}

/** Subscribe to throttled battery changes started by `startBatteryMonitoring`. */
export function subscribeToBattery(listener: (snapshot: BatterySnapshot) => void): () => void {
  return emitter.subscribe(listener);
}

/** Visual tier used by UI / floating bubble: 'critical' <=10, 'low' <=20. */
export function batteryTier(level: number): 'critical' | 'low' | 'ok' {
  if (level <= 10) return 'critical';
  if (level <= 20) return 'low';
  return 'ok';
}
