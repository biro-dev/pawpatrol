import {
  classifyMovement,
  formatSpeed,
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
    it('classifies null, negative, NaN, and < 0.5 as stationary', () => {
      expect(classifyMovement(null)).toBe('stationary');
      expect(classifyMovement(-1)).toBe('stationary');
      expect(classifyMovement(Number.NaN)).toBe('stationary');
      expect(classifyMovement(0)).toBe('stationary');
      expect(classifyMovement(0.49)).toBe('stationary');
    });

    it('classifies 0.5..2.5 inclusive as walking', () => {
      expect(classifyMovement(0.5)).toBe('walking');
      expect(classifyMovement(1.4)).toBe('walking');
      expect(classifyMovement(2.5)).toBe('walking');
    });

    it('classifies > 2.5 as driving', () => {
      expect(classifyMovement(2.51)).toBe('driving');
      expect(classifyMovement(15)).toBe('driving');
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
    const now = Date.parse('2026-12-20T12:10:00.000Z');

    it('returns false within default 5-minute threshold (inclusive)', () => {
      expect(isLocationStale('2026-12-20T12:08:00.000Z', now)).toBe(false);
      expect(isLocationStale('2026-12-20T12:05:00.000Z', now)).toBe(false);
    });

    it('returns true beyond default 5-minute threshold', () => {
      expect(isLocationStale('2026-12-20T12:04:59.999Z', now)).toBe(true);
    });

    it('respects custom threshold', () => {
      expect(isLocationStale('2026-12-20T12:09:00.000Z', now, 30_000)).toBe(
        true,
      );
      expect(isLocationStale('2026-12-20T12:09:40.000Z', now, 30_000)).toBe(
        false,
      );
    });

    it('returns true for invalid ISO timestamps', () => {
      expect(isLocationStale('not-a-date', now)).toBe(true);
      expect(isLocationStale('', now)).toBe(true);
    });
  });
});
