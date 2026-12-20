import {
  BuzzPattern,
  DistanceUnit,
  SpeechBubbleMessage,
} from '../types/models';
import { BUZZ_PATTERNS } from './buzzPatterns';
import { formatDistance } from './geo';

const DEFAULT_BUZZ_BUBBLE_TTL_MS = 6_000;
const DEFAULT_SOS_BUBBLE_TTL_MS = 12_000;
const DEFAULT_PROXIMITY_BUBBLE_TTL_MS = 8_000;
const DEFAULT_PLACE_BUBBLE_TTL_MS = 7_000;

/**
 * Creates a speech bubble message for an incoming buzz event.
 */
export function createBuzzSpeechBubble(
  senderName: string,
  pattern: BuzzPattern,
  customMessage?: string | null,
  nowMs: number = Date.now(),
): SpeechBubbleMessage {
  const config = BUZZ_PATTERNS[pattern];
  const trimmed = customMessage?.trim();

  if (pattern === 'sos') {
    const text = trimmed
      ? `SOS from ${senderName}: ${trimmed}`
      : `SOS from ${senderName}! Check in now!`;
    return {
      text,
      emoji: config.emoji,
      reason: 'buzz',
      expiresAtMs: nowMs + DEFAULT_SOS_BUBBLE_TTL_MS,
    };
  }

  const text = trimmed
    ? `${senderName}: ${trimmed}`
    : `${senderName} sent a ${config.label.toLowerCase()}!`;

  return {
    text,
    emoji: config.emoji,
    reason: 'buzz',
    expiresAtMs: nowMs + DEFAULT_BUZZ_BUBBLE_TTL_MS,
  };
}

/**
 * Creates a speech bubble message when a partner/friend is within 1 km.
 */
export function createProximitySpeechBubble(
  personName: string,
  distanceMeters: number,
  unit: DistanceUnit,
  nowMs: number = Date.now(),
): SpeechBubbleMessage {
  const formatted = formatDistance(distanceMeters, unit);
  return {
    text: `We're close! ${personName} is only ${formatted} away!`,
    emoji: '✨',
    reason: 'proximity',
    expiresAtMs: nowMs + DEFAULT_PROXIMITY_BUBBLE_TTL_MS,
  };
}

/**
 * Creates a speech bubble message for a saved-place enter/exit event.
 */
export function createPlaceSpeechBubble(
  personName: string,
  placeName: string,
  eventType: 'enter' | 'exit',
  nowMs: number = Date.now(),
): SpeechBubbleMessage {
  const verb = eventType === 'enter' ? 'arrived at' : 'left';
  const emoji = eventType === 'enter' ? '📍' : '👋';
  return {
    text: `${personName} ${verb} ${placeName}`,
    emoji,
    reason: 'place',
    expiresAtMs: nowMs + DEFAULT_PLACE_BUBBLE_TTL_MS,
  };
}

/**
 * Returns true if the speech bubble exists and has not expired yet.
 */
export function isSpeechBubbleActive(
  bubble: SpeechBubbleMessage | null,
  nowMs: number = Date.now(),
): boolean {
  if (!bubble) {
    return false;
  }
  return bubble.expiresAtMs > nowMs;
}
