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

export interface MascotSpritePair {
  idle: ImageSourcePropType;
  happy: ImageSourcePropType;
}

export const MASCOT_SPRITES: Record<AnimalId, MascotSpritePair> = {
  bunny: {
    idle: require('../../assets/mascots/mascot_bunny_idle.png'),
    happy: require('../../assets/mascots/mascot_bunny_happy.png'),
  },
  cat: {
    idle: require('../../assets/mascots/mascot_cat_idle.png'),
    happy: require('../../assets/mascots/mascot_cat_happy.png'),
  },
  shiba: {
    idle: require('../../assets/mascots/mascot_shiba_idle.png'),
    happy: require('../../assets/mascots/mascot_shiba_happy.png'),
  },
  bear: {
    idle: require('../../assets/mascots/mascot_bear_idle.png'),
    happy: require('../../assets/mascots/mascot_bear_happy.png'),
  },
  duck: {
    idle: require('../../assets/mascots/mascot_duck_idle.png'),
    happy: require('../../assets/mascots/mascot_duck_happy.png'),
  },
  frog: {
    idle: require('../../assets/mascots/mascot_frog_idle.png'),
    happy: require('../../assets/mascots/mascot_frog_happy.png'),
  },
  fox: {
    idle: require('../../assets/mascots/mascot_fox_idle.png'),
    happy: require('../../assets/mascots/mascot_fox_happy.png'),
  },
  panda: {
    idle: require('../../assets/mascots/mascot_panda_idle.png'),
    happy: require('../../assets/mascots/mascot_panda_happy.png'),
  },
  cow: {
    idle: require('../../assets/mascots/mascot_cow_idle.png'),
    happy: require('../../assets/mascots/mascot_cow_happy.png'),
  },
  dragon: {
    idle: require('../../assets/mascots/mascot_dragon_idle.png'),
    happy: require('../../assets/mascots/mascot_dragon_happy.png'),
  },
};

export function getMascotSprite(
  animal: AnimalId,
  happy = false,
): ImageSourcePropType {
  const pair = MASCOT_SPRITES[animal] ?? MASCOT_SPRITES.bunny;
  return happy ? pair.happy : pair.idle;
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
