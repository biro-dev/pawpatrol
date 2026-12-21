import { inferEmotionFromStatus } from '../src/constants/presets';

describe('inferEmotionFromStatus', () => {
  it('returns null when status is missing or neutral', () => {
    expect(inferEmotionFromStatus(null)).toBeNull();
    expect(inferEmotionFromStatus({ presetKey: 'home_safe', emoji: '🏡', message: 'Home safe' })).toBeNull();
  });

  it('maps direct emotion and activity preset keys', () => {
    expect(inferEmotionFromStatus({ presetKey: 'in_love', emoji: '🥰', message: 'In love' })).toBe('love');
    expect(inferEmotionFromStatus({ presetKey: 'miss_you', emoji: '🥺', message: 'Miss you' })).toBe('sad');
    expect(inferEmotionFromStatus({ presetKey: 'grumpy', emoji: '😤', message: 'Grumpy' })).toBe('angry');
    expect(inferEmotionFromStatus({ presetKey: 'feeling_shy', emoji: '😳', message: 'Feeling shy' })).toBe('shy');
    expect(inferEmotionFromStatus({ presetKey: 'working', emoji: '💻', message: 'Working' })).toBe('working');
    expect(inferEmotionFromStatus({ presetKey: 'gaming', emoji: '🎮', message: 'Gaming' })).toBe('gaming');
    expect(inferEmotionFromStatus({ presetKey: 'sleepy', emoji: '😴', message: 'Sleepy' })).toBe('sleepy');
  });

  it('infers emotions from custom emojis and free-form text', () => {
    expect(inferEmotionFromStatus({ presetKey: null, emoji: '❤️', message: 'hi' })).toBe('love');
    expect(inferEmotionFromStatus({ presetKey: null, emoji: '🐾', message: 'so hangry right now' })).toBe('angry');
    expect(inferEmotionFromStatus({ presetKey: null, emoji: '🐾', message: 'studying for exams' })).toBe('working');
    expect(inferEmotionFromStatus({ presetKey: null, emoji: '🐾', message: 'feeling lonely today' })).toBe('sad');
    expect(inferEmotionFromStatus({ presetKey: null, emoji: '🫣', message: 'heyy' })).toBe('shy');
    expect(inferEmotionFromStatus({ presetKey: null, emoji: '🐾', message: 'goodnight everyone' })).toBe('sleepy');
  });
});
