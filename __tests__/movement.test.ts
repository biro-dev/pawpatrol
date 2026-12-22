import {
  classifyMovement,
  formatSpeed,
  getActivityMeta,
  isLocationStale,
  smoothSpeed,
} from '../src/utils/movement';

describe('movement utilities', () => {
  describe('smoothSpeed', () => {
    it('returns 0 for empty or all-invalid samples', () => {
      expect(smoothSpeed([])).toBe(0);
      expect(smoothSpeed([-1, Number.NaN, Number.POSITIVE_INFINITY])).toBe(0);
    });

    it('averages 1-2 valid samples after filtering invalid values', () => {
      expect(smoothSpeed([1.5])).toBeCloseTo(1.5, 5);
      expect(smoothSpeed([-2, 1.0, Number.NaN, 3.0])).toBeCloseTo(2.0, 5);
    });

    it('uses median for 3-4 samples to ignore a GPS spike', () => {
      expect(smoothSpeed([1.0, 1.2, 50.0])).toBeCloseTo(1.2, 5);
      expect(smoothSpeed([1.0, 2.0, 3.0, 99.0])).toBeCloseTo(2.5, 5);
    });

    it('uses trimmed average for 5+ samples', () => {
      // Sorted: [0, 1, 2, 3, 100] -> trimmed: [1, 2, 3] -> mean 2
      expect(smoothSpeed([100, 3, 0, 2, 1])).toBeCloseTo(2, 5);
    });
  });

  describe('classifyMovement', () => {
    it('classifies null, negative, NaN, and < 0.7 as stationary (or deviceActivity)', () => {
      expect(classifyMovement(null)).toBe('stationary');
      expect(classifyMovement(-1)).toBe('stationary');
      expect(classifyMovement(Number.NaN)).toBe('stationary');
      expect(classifyMovement(0)).toBe('stationary');
      expect(classifyMovement(0.69)).toBe('stationary');
      expect(classifyMovement(0.2, { deviceActivity: 'sleeping' })).toBe('sleeping');
      expect(classifyMovement(0.2, { deviceActivity: 'gaming' })).toBe('gaming');
      expect(classifyMovement(0.2, { deviceActivity: 'using_phone' })).toBe('using_phone');
    });

    it('classifies 0.7..<2.3 as walking, 2.3..6.0 as running, and > 6.0 as driving', () => {
      expect(classifyMovement(0.7)).toBe('walking');
      expect(classifyMovement(1.4)).toBe('walking');
      expect(classifyMovement(2.29)).toBe('walking');
      expect(classifyMovement(2.3)).toBe('running');
      expect(classifyMovement(4.2)).toBe('running');
      expect(classifyMovement(6.0)).toBe('running');
      expect(classifyMovement(6.1)).toBe('driving');
      expect(classifyMovement(15)).toBe('driving');
    });

    it('ignores GPS speed spikes when accuracy > 45m', () => {
      expect(classifyMovement(12, { accuracy: 80, deviceActivity: 'using_phone' })).toBe('using_phone');
      expect(classifyMovement(12, { accuracy: 20 })).toBe('driving');
    });
  });

  describe('getActivityMeta', () => {
    it('maps stale locations to sleeping and gaming preset to gaming', () => {
      expect(getActivityMeta('using_phone', { isStale: true }).state).toBe('sleeping');
      expect(getActivityMeta('using_phone', { statusPresetKey: 'gaming' }).state).toBe('gaming');
      expect(getActivityMeta('running').label).toBe('Running');
      expect(getActivityMeta('driving').label).toBe('In a car');
    });
  });

  describe('formatSpeed', () => {
    it('formats speed in km/h and mph', () => {
      expect(formatSpeed(10, 'km')).toBe('36 km/h');
      expect(formatSpeed(10, 'mi')).toBe('22 mph');
    });

    it('handles null, negative, and NaN speeds as 0', () => {
      expect(formatSpeed(null, 'km')).toBe('0 km/h');
      expect(formatSpeed(-3, 'mi')).toBe('0 mph');
      expect(formatSpeed(Number.NaN, 'km')).toBe('0 km/h');
    });
  });

  describe('isLocationStale', () => {
    const now = Date.parse('2026-12-20T12:20:00.000Z');

    it('returns false within default 15-minute threshold (inclusive)', () => {
      expect(isLocationStale('2026-12-20T12:12:00.000Z', now)).toBe(false);
      expect(isLocationStale('2026-12-20T12:05:00.000Z', now)).toBe(false);
    });

    it('returns true beyond default 15-minute threshold', () => {
      expect(isLocationStale('2026-12-20T12:04:59.999Z', now)).toBe(true);
    });

    it('respects custom threshold', () => {
      expect(isLocationStale('2026-12-20T12:19:00.000Z', now, 30_000)).toBe(
        true,
      );
      expect(isLocationStale('2026-12-20T12:19:40.000Z', now, 30_000)).toBe(
        false,
      );
    });

    it('returns true for invalid ISO timestamps', () => {
      expect(isLocationStale('not-a-date', now)).toBe(true);
      expect(isLocationStale('', now)).toBe(true);
    });
  });
});
