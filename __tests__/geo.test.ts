import {
  buildGoogleMapsDirectionsUrl,
  estimateRoughEta,
  evaluateGeofenceTransition,
  evaluateProximity1Km,
  formatDistance,
  haversineDistanceMeters,
} from '../src/utils/geo';

describe('geo utilities', () => {
  describe('haversineDistanceMeters', () => {
    it('returns 0 for identical coordinates', () => {
      const point = { lat: 37.7749, lng: -122.4194 };
      expect(haversineDistanceMeters(point, point)).toBeCloseTo(0, 5);
    });

    it('computes known approximate distance (~111.19 km per degree latitude)', () => {
      const d = haversineDistanceMeters(
        { lat: 0, lng: 0 },
        { lat: 1, lng: 0 },
      );
      expect(d).toBeGreaterThan(111_000);
      expect(d).toBeLessThan(111_400);
    });

    it('is symmetric between A->B and B->A', () => {
      const sf = { lat: 37.7749, lng: -122.4194 };
      const la = { lat: 34.0522, lng: -118.2437 };
      expect(haversineDistanceMeters(sf, la)).toBeCloseTo(
        haversineDistanceMeters(la, sf),
        5,
      );
    });

    it('handles antipodal coordinates without NaN', () => {
      const d = haversineDistanceMeters(
        { lat: 0, lng: 0 },
        { lat: 0, lng: 180 },
      );
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeGreaterThan(20_000_000);
    });
  });

  describe('formatDistance', () => {
    it('formats metric distances below and above 1 km', () => {
      expect(formatDistance(0, 'km')).toBe('0 m');
      expect(formatDistance(420.4, 'km')).toBe('420 m');
      expect(formatDistance(999.4, 'km')).toBe('999 m');
      expect(formatDistance(1000, 'km')).toBe('1.0 km');
      expect(formatDistance(3420, 'km')).toBe('3.4 km');
    });

    it('formats imperial distances in yards and miles', () => {
      expect(formatDistance(0, 'mi')).toBe('0 yd');
      expect(formatDistance(100, 'mi')).toBe('109 yd');
      expect(formatDistance(300, 'mi')).toBe('328 yd');
      expect(formatDistance(1609.344 * 2.1, 'mi')).toBe('2.1 mi');
    });

    it('clamps negative and invalid numbers to 0', () => {
      expect(formatDistance(-50, 'km')).toBe('0 m');
      expect(formatDistance(Number.NaN, 'mi')).toBe('0 yd');
      expect(formatDistance(Number.POSITIVE_INFINITY, 'km')).toBe('0 m');
    });
  });

  describe('estimateRoughEta', () => {
    it('returns "Right here" under 50 meters', () => {
      expect(estimateRoughEta(0, 'stationary')).toBe('Right here');
      expect(estimateRoughEta(49, 'walking')).toBe('Right here');
      expect(estimateRoughEta(10, 'driving')).toBe('Right here');
    });

    it('returns walking ETA for walking and stationary states', () => {
      expect(estimateRoughEta(420, 'walking')).toBe('~5 min walk');
      expect(estimateRoughEta(420, 'stationary')).toBe('~5 min walk');
      expect(estimateRoughEta(60, 'walking')).toBe('~1 min walk');
    });

    it('returns hours for very long walks', () => {
      expect(estimateRoughEta(15_000, 'walking')).toBe('~3 hr walk');
    });

    it('returns driving ETA for driving state', () => {
      expect(estimateRoughEta(2_664, 'driving')).toBe('~4 min drive');
      expect(estimateRoughEta(100, 'driving')).toBe('~1 min drive');
    });
  });

  describe('buildGoogleMapsDirectionsUrl', () => {
    it('builds an encoded Google Maps directions URL', () => {
      const url = buildGoogleMapsDirectionsUrl(37.7749, -122.4194);
      expect(url).toBe(
        'https://www.google.com/maps/dir/?api=1&destination=37.7749%2C-122.4194',
      );
    });
  });

  describe('evaluateGeofenceTransition', () => {
    const t0 = 1_000_000;

    it('emits enter when crossing inside radius from outside', () => {
      expect(evaluateGeofenceTransition(false, 100, 100, null, t0)).toEqual({
        inside: true,
        event: 'enter',
      });
    });

    it('stays outside when beyond radius', () => {
      expect(evaluateGeofenceTransition(false, 101, 100, null, t0)).toEqual({
        inside: false,
        event: null,
      });
    });

    it('applies +20m exit hysteresis to prevent GPS bounce', () => {
      expect(evaluateGeofenceTransition(true, 110, 100, null, t0)).toEqual({
        inside: true,
        event: null,
      });
      expect(evaluateGeofenceTransition(true, 120, 100, null, t0)).toEqual({
        inside: true,
        event: null,
      });
      expect(evaluateGeofenceTransition(true, 121, 100, null, t0)).toEqual({
        inside: false,
        event: 'exit',
      });
    });

    it('enforces default 120s cooldown on transitions', () => {
      expect(
        evaluateGeofenceTransition(false, 50, 100, t0, t0 + 60_000),
      ).toEqual({
        inside: false,
        event: null,
      });
      expect(
        evaluateGeofenceTransition(true, 200, 100, t0, t0 + 119_999),
      ).toEqual({
        inside: true,
        event: null,
      });
      expect(
        evaluateGeofenceTransition(true, 200, 100, t0, t0 + 120_000),
      ).toEqual({
        inside: false,
        event: 'exit',
      });
    });

    it('handles custom cooldown and invalid inputs safely', () => {
      expect(
        evaluateGeofenceTransition(false, 50, 100, t0, t0 + 5_000, 5_000),
      ).toEqual({
        inside: true,
        event: 'enter',
      });
      expect(
        evaluateGeofenceTransition(true, Number.NaN, 100, null, t0),
      ).toEqual({
        inside: true,
        event: null,
      });
    });
  });

  describe('evaluateProximity1Km', () => {
    const t0 = 5_000_000;
    const tenMin = 10 * 60 * 1_000;

    it('alerts when entering <= 1000m from outside', () => {
      expect(evaluateProximity1Km(false, 1_000, null, t0)).toEqual({
        within1Km: true,
        shouldAlert: true,
      });
      expect(evaluateProximity1Km(false, 1_001, null, t0)).toEqual({
        within1Km: false,
        shouldAlert: false,
      });
    });

    it('does not re-alert while already within 1km and only resets > 1200m', () => {
      expect(evaluateProximity1Km(true, 800, t0, t0 + tenMin * 2)).toEqual({
        within1Km: true,
        shouldAlert: false,
      });
      expect(evaluateProximity1Km(true, 1_200, t0, t0 + tenMin * 2)).toEqual({
        within1Km: true,
        shouldAlert: false,
      });
      expect(evaluateProximity1Km(true, 1_201, t0, t0 + tenMin * 2)).toEqual({
        within1Km: false,
        shouldAlert: false,
      });
    });

    it('enforces cooldown when re-entering after reset', () => {
      expect(evaluateProximity1Km(false, 900, t0, t0 + tenMin - 1)).toEqual({
        within1Km: true,
        shouldAlert: false,
      });
      expect(evaluateProximity1Km(false, 900, t0, t0 + tenMin)).toEqual({
        within1Km: true,
        shouldAlert: true,
      });
    });

    it('handles invalid/negative distances safely', () => {
      expect(evaluateProximity1Km(false, -10, null, t0)).toEqual({
        within1Km: false,
        shouldAlert: false,
      });
      expect(evaluateProximity1Km(true, Number.NaN, null, t0)).toEqual({
        within1Km: true,
        shouldAlert: false,
      });
    });
  });
});
