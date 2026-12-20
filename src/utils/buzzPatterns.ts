import { BuzzPattern } from '../types/models';

export interface BuzzPatternConfig {
  label: string;
  emoji: string;
  description: string;
  vibrationMs: number[];
  requiresHold: boolean;
  cooldownMs: number;
}

export const BUZZ_PATTERNS: Record<BuzzPattern, BuzzPatternConfig> = {
  short: {
    label: 'Quick Ping',
    emoji: '👋',
    description: 'A gentle tap to say hi',
    vibrationMs: [200],
    requiresHold: false,
    cooldownMs: 5_000,
  },
  double: {
    label: 'Double Tap',
    emoji: '💛',
    description: 'Thinking of you!',
    vibrationMs: [200, 120, 200],
    requiresHold: false,
    cooldownMs: 5_000,
  },
  heartbeat: {
    label: 'Heartbeat',
    emoji: '💓',
    description: 'A warm double-beat hug',
    vibrationMs: [150, 100, 300, 400, 150, 100, 300],
    requiresHold: false,
    cooldownMs: 5_000,
  },
  sos: {
    label: 'SOS',
    emoji: '🚨',
    description: 'Hold to send an urgent alert',
    vibrationMs: [
      150, 100, 150, 100, 150, 250, 400, 100, 400, 100, 400, 250, 150, 100, 150,
      100, 150,
    ],
    requiresHold: true,
    cooldownMs: 0,
  },
};

/**
 * Checks whether a buzz pattern can be sent now.
 * Normal buzzes share a 5s cooldown; SOS has no lockout.
 */
export function canSendBuzz(
  pattern: BuzzPattern,
  lastNormalBuzzAtMs: number | null,
  nowMs: number,
): { allowed: boolean; remainingMs: number } {
  const { cooldownMs } = BUZZ_PATTERNS[pattern];
  if (cooldownMs <= 0 || lastNormalBuzzAtMs === null) {
    return { allowed: true, remainingMs: 0 };
  }

  const elapsed = nowMs - lastNormalBuzzAtMs;
  if (elapsed >= cooldownMs) {
    return { allowed: true, remainingMs: 0 };
  }

  const remainingMs = Math.min(cooldownMs, cooldownMs - elapsed);
  return { allowed: false, remainingMs };
}
