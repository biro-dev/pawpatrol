import type { AvatarReaction, UserStatus } from '../types/models';

export interface QuickStatusPreset {
  key: string;
  label: string;
  emoji: string;
  tint: string;
}

export const MAX_CUSTOM_STATUS_LENGTH = 80;

export const QUICK_STATUS_PRESETS: QuickStatusPreset[] = [
  {
    key: 'in_love',
    label: 'In love',
    emoji: '🥰',
    tint: '#FFE4EE',
  },
  {
    key: 'miss_you',
    label: 'Miss you',
    emoji: '🥺',
    tint: '#EDE8FF',
  },
  {
    key: 'grumpy',
    label: 'Grumpy',
    emoji: '😤',
    tint: '#FFE8E6',
  },
  {
    key: 'feeling_shy',
    label: 'Feeling shy',
    emoji: '😳',
    tint: '#FFEAF2',
  },
  {
    key: 'working',
    label: 'Working',
    emoji: '💻',
    tint: '#E6F5FF',
  },
  {
    key: 'gaming',
    label: 'Gaming',
    emoji: '🎮',
    tint: '#EFE8FF',
  },
  {
    key: 'sleepy',
    label: 'Sleepy',
    emoji: '😴',
    tint: '#EBE8FF',
  },
  {
    key: 'on_my_way',
    label: 'On my way',
    emoji: '🚗',
    tint: '#EAF4FF',
  },
  {
    key: 'home_safe',
    label: 'Home safe',
    emoji: '🏡',
    tint: '#E6F9F3',
  },
  {
    key: 'call_me_when_free',
    label: 'Call me',
    emoji: '📞',
    tint: '#F3EEFF',
  },
];

export const CUSTOM_STATUS_EMOJIS: string[] = [
  '🥰',
  '🥺',
  '😤',
  '😳',
  '😴',
  '💻',
  '🎮',
  '💖',
  '🐾',
  '☕',
  '🍜',
  '🧸',
  '🌙',
  '✨',
  '🎧',
  '🚶',
  '📚',
];

export type StatusEmotionReaction = Extract<
  AvatarReaction,
  'love' | 'sad' | 'angry' | 'shy' | 'working' | 'gaming' | 'sleepy'
>;

const LOVE_EMOJIS = ['🥰', '😍', '❤️', '❤', '💕', '💖', '💗', '💘', '💓', '💞', '🫶', '😘', '💌'];
const SAD_EMOJIS = ['😢', '🥺', '😭', '😔', '😞', '💔', '😿'];
const ANGRY_EMOJIS = ['😠', '😤', '😡', '🤬', '💢', '😒', '🙄'];
const SHY_EMOJIS = ['😳', '🫣', '🙈', '☺️', '☺'];
const WORKING_EMOJIS = ['💻', '💼', '📚', '📝', '🧑‍💻', '🖥️', '🖥'];
const GAMING_EMOJIS = ['🎮', '🕹️', '🕹', '👾'];
const SLEEPY_EMOJIS = ['😴', '💤', '🥱', '🛌'];

/**
 * Maps a user's active status (preset key, emoji, or free-form message) into a
 * mascot emotion / activity reaction so the animal's face matches how they feel.
 */
export function inferEmotionFromStatus(
  status: Pick<UserStatus, 'presetKey' | 'emoji' | 'message'> | null | undefined,
): StatusEmotionReaction | null {
  if (!status) return null;
  const preset = (status.presetKey ?? '').trim().toLowerCase();
  const emoji = (status.emoji ?? '').trim();
  const msg = (status.message ?? '').trim().toLowerCase();

  // 1. Direct preset key matches
  if (preset === 'in_love') return 'love';
  if (preset === 'miss_you') return 'sad';
  if (preset === 'grumpy') return 'angry';
  if (preset === 'feeling_shy') return 'shy';
  if (preset === 'working' || preset === 'busy_right_now') return 'working';
  if (preset === 'gaming') return 'gaming';
  if (preset === 'sleepy') return 'sleepy';

  // 2. Emoji matches (array `.includes` avoids UTF-16 surrogate-pair regex collisions)
  if (emoji) {
    if (LOVE_EMOJIS.some((e) => emoji.includes(e))) return 'love';
    if (SAD_EMOJIS.some((e) => emoji.includes(e))) return 'sad';
    if (ANGRY_EMOJIS.some((e) => emoji.includes(e))) return 'angry';
    if (SHY_EMOJIS.some((e) => emoji.includes(e))) return 'shy';
    if (WORKING_EMOJIS.some((e) => emoji.includes(e))) return 'working';
    if (GAMING_EMOJIS.some((e) => emoji.includes(e))) return 'gaming';
    if (SLEEPY_EMOJIS.some((e) => emoji.includes(e))) return 'sleepy';
  }

  // 3. Free-form message keyword matches
  if (/\b(love|lov|kiss|heart|adore|babe|crush)\b/.test(msg)) return 'love';
  if (/\b(sad|miss|lonely|cry|crying|pout|down|upset|hurt)\b/.test(msg)) return 'sad';
  if (/\b(angry|mad|hangry|grumpy|annoyed|furious|ugh|grr)\b/.test(msg)) return 'angry';
  if (/\b(shy|blush|embarrass|awkward|nervous)\b/.test(msg)) return 'shy';
  if (/\b(work|working|study|studying|meeting|office|class|homework|coding|busy)\b/.test(msg)) return 'working';
  if (/\b(game|gaming|playing|valorant|mlbb|roblox|minecraft|genshin|ranked)\b/.test(msg)) return 'gaming';
  if (/\b(sleep|sleepy|nap|napping|tired|bed|goodnight|gn|zzz)\b/.test(msg)) return 'sleepy';

  return null;
}

export interface PlacePreset {
  key: string;
  name: string;
  icon: string;
  defaultRadiusMeters: number;
}

export const SAVED_PLACE_PRESETS: PlacePreset[] = [
  { key: 'home', name: 'Home', icon: '🏡', defaultRadiusMeters: 120 },
  { key: 'work', name: 'Work', icon: '💼', defaultRadiusMeters: 150 },
  { key: 'school', name: 'School', icon: '🎒', defaultRadiusMeters: 180 },
];

export const PLACE_ICONS: string[] = [
  '🏡',
  '💼',
  '🎒',
  '☕',
  '🏋️',
  '🛒',
  '🌸',
  '🎬',
  '🍜',
  '🏥',
];
