import type { ImageSourcePropType } from 'react-native';
import { AnimalId } from '../types/models';

export interface AnimalMetadata {
  id: AnimalId;
  name: string;
  shortName: string;
  emoji: string;
  defaultColor: string;
  furColor: string;
  earInnerColor: string;
  cheekColor: string;
  snoutColor: string;
  catchphrase: string;
  vibe: string;
}

export type MascotPose =
  | 'idle'
  | 'happy'
  | 'sleep'
  | 'blink'
  | 'surprised'
  | 'shy'
  | 'love'
  | 'sad'
  | 'angry'
  | 'yawn'
  | 'phone'
  | 'gaming'
  | 'driving'
  | 'walking'
  | 'running'
  | 'working';

export type MascotSpritePair = Record<MascotPose, ImageSourcePropType>;

export const MASCOT_SPRITES: Record<AnimalId, MascotSpritePair> = {
  bunny: {
    idle: require('../../assets/mascots/mascot_bunny_idle.png'),
    happy: require('../../assets/mascots/mascot_bunny_happy.png'),
    sleep: require('../../assets/mascots/mascot_bunny_sleep.png'),
    blink: require('../../assets/mascots/mascot_bunny_blink.png'),
    surprised: require('../../assets/mascots/mascot_bunny_surprised.png'),
    shy: require('../../assets/mascots/mascot_bunny_shy.png'),
    love: require('../../assets/mascots/mascot_bunny_love.png'),
    sad: require('../../assets/mascots/mascot_bunny_sad.png'),
    angry: require('../../assets/mascots/mascot_bunny_angry.png'),
    yawn: require('../../assets/mascots/mascot_bunny_yawn.png'),
    phone: require('../../assets/mascots/mascot_bunny_phone.png'),
    gaming: require('../../assets/mascots/mascot_bunny_gaming.png'),
    driving: require('../../assets/mascots/mascot_bunny_driving.png'),
    walking: require('../../assets/mascots/mascot_bunny_walking.png'),
    running: require('../../assets/mascots/mascot_bunny_running.png'),
    working: require('../../assets/mascots/mascot_bunny_working.png'),
  },
  cat: {
    idle: require('../../assets/mascots/mascot_cat_idle.png'),
    happy: require('../../assets/mascots/mascot_cat_happy.png'),
    sleep: require('../../assets/mascots/mascot_cat_sleep.png'),
    blink: require('../../assets/mascots/mascot_cat_blink.png'),
    surprised: require('../../assets/mascots/mascot_cat_surprised.png'),
    shy: require('../../assets/mascots/mascot_cat_shy.png'),
    love: require('../../assets/mascots/mascot_cat_love.png'),
    sad: require('../../assets/mascots/mascot_cat_sad.png'),
    angry: require('../../assets/mascots/mascot_cat_angry.png'),
    yawn: require('../../assets/mascots/mascot_cat_yawn.png'),
    phone: require('../../assets/mascots/mascot_cat_phone.png'),
    gaming: require('../../assets/mascots/mascot_cat_gaming.png'),
    driving: require('../../assets/mascots/mascot_cat_driving.png'),
    walking: require('../../assets/mascots/mascot_cat_walking.png'),
    running: require('../../assets/mascots/mascot_cat_running.png'),
    working: require('../../assets/mascots/mascot_cat_working.png'),
  },
  shiba: {
    idle: require('../../assets/mascots/mascot_shiba_idle.png'),
    happy: require('../../assets/mascots/mascot_shiba_happy.png'),
    sleep: require('../../assets/mascots/mascot_shiba_sleep.png'),
    blink: require('../../assets/mascots/mascot_shiba_blink.png'),
    surprised: require('../../assets/mascots/mascot_shiba_surprised.png'),
    shy: require('../../assets/mascots/mascot_shiba_shy.png'),
    love: require('../../assets/mascots/mascot_shiba_love.png'),
    sad: require('../../assets/mascots/mascot_shiba_sad.png'),
    angry: require('../../assets/mascots/mascot_shiba_angry.png'),
    yawn: require('../../assets/mascots/mascot_shiba_yawn.png'),
    phone: require('../../assets/mascots/mascot_shiba_phone.png'),
    gaming: require('../../assets/mascots/mascot_shiba_gaming.png'),
    driving: require('../../assets/mascots/mascot_shiba_driving.png'),
    walking: require('../../assets/mascots/mascot_shiba_walking.png'),
    running: require('../../assets/mascots/mascot_shiba_running.png'),
    working: require('../../assets/mascots/mascot_shiba_working.png'),
  },
  bear: {
    idle: require('../../assets/mascots/mascot_bear_idle.png'),
    happy: require('../../assets/mascots/mascot_bear_happy.png'),
    sleep: require('../../assets/mascots/mascot_bear_sleep.png'),
    blink: require('../../assets/mascots/mascot_bear_blink.png'),
    surprised: require('../../assets/mascots/mascot_bear_surprised.png'),
    shy: require('../../assets/mascots/mascot_bear_shy.png'),
    love: require('../../assets/mascots/mascot_bear_love.png'),
    sad: require('../../assets/mascots/mascot_bear_sad.png'),
    angry: require('../../assets/mascots/mascot_bear_angry.png'),
    yawn: require('../../assets/mascots/mascot_bear_yawn.png'),
    phone: require('../../assets/mascots/mascot_bear_phone.png'),
    gaming: require('../../assets/mascots/mascot_bear_gaming.png'),
    driving: require('../../assets/mascots/mascot_bear_driving.png'),
    walking: require('../../assets/mascots/mascot_bear_walking.png'),
    running: require('../../assets/mascots/mascot_bear_running.png'),
    working: require('../../assets/mascots/mascot_bear_working.png'),
  },
  duck: {
    idle: require('../../assets/mascots/mascot_duck_idle.png'),
    happy: require('../../assets/mascots/mascot_duck_happy.png'),
    sleep: require('../../assets/mascots/mascot_duck_sleep.png'),
    blink: require('../../assets/mascots/mascot_duck_blink.png'),
    surprised: require('../../assets/mascots/mascot_duck_surprised.png'),
    shy: require('../../assets/mascots/mascot_duck_shy.png'),
    love: require('../../assets/mascots/mascot_duck_love.png'),
    sad: require('../../assets/mascots/mascot_duck_sad.png'),
    angry: require('../../assets/mascots/mascot_duck_angry.png'),
    yawn: require('../../assets/mascots/mascot_duck_yawn.png'),
    phone: require('../../assets/mascots/mascot_duck_phone.png'),
    gaming: require('../../assets/mascots/mascot_duck_gaming.png'),
    driving: require('../../assets/mascots/mascot_duck_driving.png'),
    walking: require('../../assets/mascots/mascot_duck_walking.png'),
    running: require('../../assets/mascots/mascot_duck_running.png'),
    working: require('../../assets/mascots/mascot_duck_working.png'),
  },
  frog: {
    idle: require('../../assets/mascots/mascot_frog_idle.png'),
    happy: require('../../assets/mascots/mascot_frog_happy.png'),
    sleep: require('../../assets/mascots/mascot_frog_sleep.png'),
    blink: require('../../assets/mascots/mascot_frog_blink.png'),
    surprised: require('../../assets/mascots/mascot_frog_surprised.png'),
    shy: require('../../assets/mascots/mascot_frog_shy.png'),
    love: require('../../assets/mascots/mascot_frog_love.png'),
    sad: require('../../assets/mascots/mascot_frog_sad.png'),
    angry: require('../../assets/mascots/mascot_frog_angry.png'),
    yawn: require('../../assets/mascots/mascot_frog_yawn.png'),
    phone: require('../../assets/mascots/mascot_frog_phone.png'),
    gaming: require('../../assets/mascots/mascot_frog_gaming.png'),
    driving: require('../../assets/mascots/mascot_frog_driving.png'),
    walking: require('../../assets/mascots/mascot_frog_walking.png'),
    running: require('../../assets/mascots/mascot_frog_running.png'),
    working: require('../../assets/mascots/mascot_frog_working.png'),
  },
  fox: {
    idle: require('../../assets/mascots/mascot_fox_idle.png'),
    happy: require('../../assets/mascots/mascot_fox_happy.png'),
    sleep: require('../../assets/mascots/mascot_fox_sleep.png'),
    blink: require('../../assets/mascots/mascot_fox_blink.png'),
    surprised: require('../../assets/mascots/mascot_fox_surprised.png'),
    shy: require('../../assets/mascots/mascot_fox_shy.png'),
    love: require('../../assets/mascots/mascot_fox_love.png'),
    sad: require('../../assets/mascots/mascot_fox_sad.png'),
    angry: require('../../assets/mascots/mascot_fox_angry.png'),
    yawn: require('../../assets/mascots/mascot_fox_yawn.png'),
    phone: require('../../assets/mascots/mascot_fox_phone.png'),
    gaming: require('../../assets/mascots/mascot_fox_gaming.png'),
    driving: require('../../assets/mascots/mascot_fox_driving.png'),
    walking: require('../../assets/mascots/mascot_fox_walking.png'),
    running: require('../../assets/mascots/mascot_fox_running.png'),
    working: require('../../assets/mascots/mascot_fox_working.png'),
  },
  panda: {
    idle: require('../../assets/mascots/mascot_panda_idle.png'),
    happy: require('../../assets/mascots/mascot_panda_happy.png'),
    sleep: require('../../assets/mascots/mascot_panda_sleep.png'),
    blink: require('../../assets/mascots/mascot_panda_blink.png'),
    surprised: require('../../assets/mascots/mascot_panda_surprised.png'),
    shy: require('../../assets/mascots/mascot_panda_shy.png'),
    love: require('../../assets/mascots/mascot_panda_love.png'),
    sad: require('../../assets/mascots/mascot_panda_sad.png'),
    angry: require('../../assets/mascots/mascot_panda_angry.png'),
    yawn: require('../../assets/mascots/mascot_panda_yawn.png'),
    phone: require('../../assets/mascots/mascot_panda_phone.png'),
    gaming: require('../../assets/mascots/mascot_panda_gaming.png'),
    driving: require('../../assets/mascots/mascot_panda_driving.png'),
    walking: require('../../assets/mascots/mascot_panda_walking.png'),
    running: require('../../assets/mascots/mascot_panda_running.png'),
    working: require('../../assets/mascots/mascot_panda_working.png'),
  },
  cow: {
    idle: require('../../assets/mascots/mascot_cow_idle.png'),
    happy: require('../../assets/mascots/mascot_cow_happy.png'),
    sleep: require('../../assets/mascots/mascot_cow_sleep.png'),
    blink: require('../../assets/mascots/mascot_cow_blink.png'),
    surprised: require('../../assets/mascots/mascot_cow_surprised.png'),
    shy: require('../../assets/mascots/mascot_cow_shy.png'),
    love: require('../../assets/mascots/mascot_cow_love.png'),
    sad: require('../../assets/mascots/mascot_cow_sad.png'),
    angry: require('../../assets/mascots/mascot_cow_angry.png'),
    yawn: require('../../assets/mascots/mascot_cow_yawn.png'),
    phone: require('../../assets/mascots/mascot_cow_phone.png'),
    gaming: require('../../assets/mascots/mascot_cow_gaming.png'),
    driving: require('../../assets/mascots/mascot_cow_driving.png'),
    walking: require('../../assets/mascots/mascot_cow_walking.png'),
    running: require('../../assets/mascots/mascot_cow_running.png'),
    working: require('../../assets/mascots/mascot_cow_working.png'),
  },
  dragon: {
    idle: require('../../assets/mascots/mascot_dragon_idle.png'),
    happy: require('../../assets/mascots/mascot_dragon_happy.png'),
    sleep: require('../../assets/mascots/mascot_dragon_sleep.png'),
    blink: require('../../assets/mascots/mascot_dragon_blink.png'),
    surprised: require('../../assets/mascots/mascot_dragon_surprised.png'),
    shy: require('../../assets/mascots/mascot_dragon_shy.png'),
    love: require('../../assets/mascots/mascot_dragon_love.png'),
    sad: require('../../assets/mascots/mascot_dragon_sad.png'),
    angry: require('../../assets/mascots/mascot_dragon_angry.png'),
    yawn: require('../../assets/mascots/mascot_dragon_yawn.png'),
    phone: require('../../assets/mascots/mascot_dragon_phone.png'),
    gaming: require('../../assets/mascots/mascot_dragon_gaming.png'),
    driving: require('../../assets/mascots/mascot_dragon_driving.png'),
    walking: require('../../assets/mascots/mascot_dragon_walking.png'),
    running: require('../../assets/mascots/mascot_dragon_running.png'),
    working: require('../../assets/mascots/mascot_dragon_working.png'),
  },
};

export function getMascotSprite(
  animal: AnimalId,
  poseOrHappy: boolean | MascotPose = false,
): ImageSourcePropType {
  const set = MASCOT_SPRITES[animal] ?? MASCOT_SPRITES.bunny;
  if (typeof poseOrHappy === 'boolean') {
    return poseOrHappy ? set.happy : set.idle;
  }
  return set[poseOrHappy] ?? set.idle;
}

export const ANIMALS: Record<AnimalId, AnimalMetadata> = {
  bunny: {
    id: 'bunny',
    name: 'Mochi Bunny',
    shortName: 'Bunny',
    emoji: '🐰',
    defaultColor: '#FFD6E5',
    furColor: '#FFF9FB',
    earInnerColor: '#FFB3CC',
    cheekColor: '#FF9EBB',
    snoutColor: '#FFE8F0',
    catchphrase: 'Hopping right over to you!',
    vibe: 'Sweet & cuddly',
  },
  cat: {
    id: 'cat',
    name: 'White Cat',
    shortName: 'Cat',
    emoji: '🐱',
    defaultColor: '#E5DBFF',
    furColor: '#FFFFFF',
    earInnerColor: '#FFB6C8',
    cheekColor: '#FFA7B8',
    snoutColor: '#FFFFFF',
    catchphrase: 'Purr-fectly close by~',
    vibe: 'Cozy & playful',
  },
  shiba: {
    id: 'shiba',
    name: 'Honey Shiba',
    shortName: 'Shiba',
    emoji: '🐶',
    defaultColor: '#FFE5B4',
    furColor: '#F5B971',
    earInnerColor: '#FFE5C4',
    cheekColor: '#FF9E8A',
    snoutColor: '#FFF8EE',
    catchphrase: 'Much close, very happy!',
    vibe: 'Loyal & bouncy',
  },
  fox: {
    id: 'fox',
    name: 'Red Panda',
    shortName: 'Red Panda',
    emoji: '🦊',
    defaultColor: '#FFD8BE',
    furColor: '#E46E3C',
    earInnerColor: '#FFF1E6',
    cheekColor: '#FF8A80',
    snoutColor: '#FFF8F2',
    catchphrase: 'Cozy striped tail vibes!',
    vibe: 'Fluffy & bright',
  },
  cow: {
    id: 'cow',
    name: 'Milky Cow',
    shortName: 'Cow',
    emoji: '🐮',
    defaultColor: '#DCEEFF',
    furColor: '#FFFFFF',
    earInnerColor: '#FFB6C8',
    cheekColor: '#FF9EBB',
    snoutColor: '#FFD1DC',
    catchphrase: 'Moo-ving right along!',
    vibe: 'Gentle & adorable',
  },
  dragon: {
    id: 'dragon',
    name: 'Mint Dragon',
    shortName: 'Dragon',
    emoji: '🐉',
    defaultColor: '#D0F4DE',
    furColor: '#7FD9A8',
    earInnerColor: '#C9F5DB',
    cheekColor: '#FFA89A',
    snoutColor: '#DFFBE9',
    catchphrase: 'Tiny wings, big heart!',
    vibe: 'Magical & sweet',
  },
  bear: {
    id: 'bear',
    name: 'Cocoa Bear',
    shortName: 'Bear',
    emoji: '🐻',
    defaultColor: '#EAD4C3',
    furColor: '#C59573',
    earInnerColor: '#EBC9AE',
    cheekColor: '#F4A29E',
    snoutColor: '#F8E6D8',
    catchphrase: 'Sending a giant bear hug!',
    vibe: 'Warm & gentle',
  },
  duck: {
    id: 'duck',
    name: 'Butter Duck',
    shortName: 'Duck',
    emoji: '🐥',
    defaultColor: '#FFF0B3',
    furColor: '#FFE680',
    earInnerColor: '#FFD166',
    cheekColor: '#FFA69E',
    snoutColor: '#FF9F43',
    catchphrase: 'Quack! Thinking of you!',
    vibe: 'Sunny & cheerful',
  },
  frog: {
    id: 'frog',
    name: 'Matcha Frog',
    shortName: 'Frog',
    emoji: '🐸',
    defaultColor: '#D0F4DE',
    furColor: '#9BE0B0',
    earInnerColor: '#76C893',
    cheekColor: '#FF9EBB',
    snoutColor: '#E9FBF0',
    catchphrase: 'Ribbit~ on my lily pad!',
    vibe: 'Chill & bubbly',
  },
  panda: {
    id: 'panda',
    name: 'Boba Panda',
    shortName: 'Panda',
    emoji: '🐼',
    defaultColor: '#DCEEFF',
    furColor: '#FFFFFF',
    earInnerColor: '#4A3F42',
    cheekColor: '#FFACC7',
    snoutColor: '#F7F1F3',
    catchphrase: 'Snack break & chill~',
    vibe: 'Snuggly & calm',
  },
};

export const ANIMAL_LIST: AnimalMetadata[] = [
  ANIMALS.bunny,
  ANIMALS.cat,
  ANIMALS.shiba,
  ANIMALS.fox,
  ANIMALS.cow,
  ANIMALS.dragon,
  ANIMALS.bear,
  ANIMALS.duck,
  ANIMALS.frog,
  ANIMALS.panda,
];

export const PASTEL_AVATAR_COLORS: string[] = [
  '#FFD6E5', // Blush pink
  '#FFE0C4', // Peach cream
  '#FFF0B3', // Buttercup
  '#D0F4DE', // Matcha mint
  '#DCEEFF', // Baby sky
  '#E5DBFF', // Soft lavender
  '#EAD4C3', // Milk tea
  '#FFD8BE', // Apricot
];

export function getAnimalMeta(animal: AnimalId): AnimalMetadata {
  return ANIMALS[animal] ?? ANIMALS.bunny;
}
