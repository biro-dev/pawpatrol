export interface QuickStatusPreset {
  key: string;
  label: string;
  emoji: string;
  tint: string;
}

export const MAX_CUSTOM_STATUS_LENGTH = 80;

export const QUICK_STATUS_PRESETS: QuickStatusPreset[] = [
  {
    key: 'on_my_way',
    label: 'On my way',
    emoji: '🚗',
    tint: '#EAF4FF',
  },
  {
    key: 'miss_you',
    label: 'Miss you',
    emoji: '💌',
    tint: '#FFE8F0',
  },
  {
    key: 'home_safe',
    label: 'Home safe',
    emoji: '🏡',
    tint: '#E6F9F3',
  },
  {
    key: 'busy_right_now',
    label: 'Busy right now',
    emoji: '🎧',
    tint: '#FFF3DF',
  },
  {
    key: 'gaming',
    label: 'Gaming',
    emoji: '🎮',
    tint: '#EFE8FF',
  },
  {
    key: 'call_me_when_free',
    label: 'Call me when free',
    emoji: '📞',
    tint: '#F3EEFF',
  },
];

export const CUSTOM_STATUS_EMOJIS: string[] = [
  '💖',
  '🐾',
  '🎮',
  '☕',
  '🍜',
  '🧸',
  '🌙',
  '✨',
  '🎧',
  '🚶',
  '🛍️',
  '📚',
  '😴',
];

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
