import { BUZZ_PATTERNS, canSendBuzz } from '../src/utils/buzzPatterns';

describe('buzzPatterns utilities', () => {
  describe('BUZZ_PATTERNS', () => {
    it('defines expected vibration patterns, cooldowns, and hold flags', () => {
      expect(BUZZ_PATTERNS.short.vibrationMs).toEqual([200]);
      expect(BUZZ_PATTERNS.short.cooldownMs).toBe(5_000);
      expect(BUZZ_PATTERNS.short.requiresHold).toBe(false);

      expect(BUZZ_PATTERNS.double.vibrationMs).toEqual([200, 120, 200]);
      expect(BUZZ_PATTERNS.double.cooldownMs).toBe(5_000);
      expect(BUZZ_PATTERNS.double.requiresHold).toBe(false);

      expect(BUZZ_PATTERNS.heartbeat.vibrationMs).toEqual([
        150, 100, 300, 400, 150, 100, 300,
      ]);
      expect(BUZZ_PATTERNS.heartbeat.cooldownMs).toBe(5_000);
      expect(BUZZ_PATTERNS.heartbeat.requiresHold).toBe(false);

      expect(BUZZ_PATTERNS.sos.vibrationMs).toEqual([
        150, 100, 150, 100, 150, 250, 400, 100, 400, 100, 400, 250, 150, 100,
        150, 100, 150,
      ]);
      expect(BUZZ_PATTERNS.sos.cooldownMs).toBe(0);
      expect(BUZZ_PATTERNS.sos.requiresHold).toBe(true);
    });
  });

  describe('canSendBuzz', () => {
    const now = 100_000;

    it('allows normal buzzes when no previous buzz has been sent', () => {
      expect(canSendBuzz('short', null, now)).toEqual({
        allowed: true,
        remainingMs: 0,
      });
    });

    it('blocks normal buzzes during the 5s cooldown and reports remaining ms', () => {
      expect(canSendBuzz('double', now - 2_000, now)).toEqual({
        allowed: false,
        remainingMs: 3_000,
      });
      expect(canSendBuzz('heartbeat', now - 4_999, now)).toEqual({
        allowed: false,
        remainingMs: 1,
      });
    });

    it('allows normal buzzes once cooldown expires', () => {
      expect(canSendBuzz('short', now - 5_000, now)).toEqual({
        allowed: true,
        remainingMs: 0,
      });
      expect(canSendBuzz('double', now - 10_000, now)).toEqual({
        allowed: true,
        remainingMs: 0,
      });
    });

    it('caps remainingMs at cooldownMs if clock skews backward', () => {
      expect(canSendBuzz('short', now + 2_000, now)).toEqual({
        allowed: false,
        remainingMs: 5_000,
      });
    });

    it('never locks out SOS even right after another buzz', () => {
      expect(canSendBuzz('sos', now, now)).toEqual({
        allowed: true,
        remainingMs: 0,
      });
      expect(canSendBuzz('sos', now - 100, now)).toEqual({
        allowed: true,
        remainingMs: 0,
      });
    });
  });
});
