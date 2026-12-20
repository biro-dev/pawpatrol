import {
  createBuzzSpeechBubble,
  createPlaceSpeechBubble,
  createProximitySpeechBubble,
  isSpeechBubbleActive,
} from '../src/utils/speechBubbles';

describe('speechBubbles utilities', () => {
  const now = 1_000_000;

  describe('createBuzzSpeechBubble', () => {
    it('creates a default buzz bubble without a custom message', () => {
      const bubble = createBuzzSpeechBubble('Alex', 'heartbeat', null, now);
      expect(bubble).toEqual({
        text: 'Alex sent a heartbeat!',
        emoji: '💓',
        reason: 'buzz',
        expiresAtMs: now + 6_000,
      });
    });

    it('uses trimmed custom message when provided', () => {
      const bubble = createBuzzSpeechBubble('Alex', 'short', '  Miss you  ', now);
      expect(bubble.text).toBe('Alex: Miss you');
      expect(bubble.emoji).toBe('👋');
      expect(bubble.reason).toBe('buzz');
    });

    it('falls back to default message if custom message is whitespace-only', () => {
      const bubble = createBuzzSpeechBubble('Sam', 'double', '   ', now);
      expect(bubble.text).toBe('Sam sent a double tap!');
    });

    it('gives SOS bubbles an urgent message and longer TTL', () => {
      const bubble = createBuzzSpeechBubble('Alex', 'sos', null, now);
      expect(bubble).toEqual({
        text: 'SOS from Alex! Check in now!',
        emoji: '🚨',
        reason: 'buzz',
        expiresAtMs: now + 12_000,
      });

      const withMsg = createBuzzSpeechBubble('Alex', 'sos', 'Flat tire', now);
      expect(withMsg.text).toBe('SOS from Alex: Flat tire');
    });
  });

  describe('createProximitySpeechBubble', () => {
    it('formats metric and imperial proximity bubbles', () => {
      const metric = createProximitySpeechBubble('Alex', 820, 'km', now);
      expect(metric).toEqual({
        text: "We're close! Alex is only 820 m away!",
        emoji: '✨',
        reason: 'proximity',
        expiresAtMs: now + 8_000,
      });

      const imperial = createProximitySpeechBubble('Sam', 500, 'mi', now);
      expect(imperial.text).toBe("We're close! Sam is only 0.3 mi away!");
    });
  });

  describe('createPlaceSpeechBubble', () => {
    it('formats enter and exit place bubbles', () => {
      const enter = createPlaceSpeechBubble('Alex', 'Home', 'enter', now);
      expect(enter).toEqual({
        text: 'Alex arrived at Home',
        emoji: '📍',
        reason: 'place',
        expiresAtMs: now + 7_000,
      });

      const exit = createPlaceSpeechBubble('Alex', 'Work', 'exit', now);
      expect(exit).toEqual({
        text: 'Alex left Work',
        emoji: '👋',
        reason: 'place',
        expiresAtMs: now + 7_000,
      });
    });
  });

  describe('isSpeechBubbleActive', () => {
    it('returns false for null bubbles', () => {
      expect(isSpeechBubbleActive(null, now)).toBe(false);
    });

    it('returns true only strictly before expiresAtMs', () => {
      const bubble = createBuzzSpeechBubble('Alex', 'short', null, now);
      expect(isSpeechBubbleActive(bubble, now + 5_999)).toBe(true);
      expect(isSpeechBubbleActive(bubble, now + 6_000)).toBe(false);
      expect(isSpeechBubbleActive(bubble, now + 7_000)).toBe(false);
    });
  });
});
