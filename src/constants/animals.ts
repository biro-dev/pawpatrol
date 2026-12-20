import { AnimalId } from '../types/models';

export interface AnimalMetadata {
  id: AnimalId;
  name: string;
  emoji: string;
  defaultColor: string;
  furColor: string;
  earInnerColor: string;
  cheekColor: string;
  snoutColor: string;
  catchphrase: string;
  vibe: string;
}

export const ANIMALS: Record<AnimalId, AnimalMetadata> = {
  bunny: {
    id: 'bunny',
    name: 'Mochi Bunny',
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
    name: 'Peach Cat',
    emoji: '🐱',
    defaultColor: '#FFE0C4',
    furColor: '#FFF2E6',
    earInnerColor: '#FFB6A3',
    cheekColor: '#FFA799',
    snoutColor: '#FFFFFF',
    catchphrase: 'Purr-fectly close by~',
    vibe: 'Cozy & playful',
  },
  shiba: {
    id: 'shiba',
    name: 'Honey Shiba',
    emoji: '🐶',
    defaultColor: '#FFE5B4',
    furColor: '#F5B971',
    earInnerColor: '#FFE5C4',
    cheekColor: '#FF9E8A',
    snoutColor: '#FFF8EE',
    catchphrase: 'Much close, very happy!',
    vibe: 'Loyal & bouncy',
  },
  bear: {
    id: 'bear',
    name: 'Cocoa Bear',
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
    emoji: '🐸',
    defaultColor: '#D0F4DE',
    furColor: '#9BE0B0',
    earInnerColor: '#76C893',
    cheekColor: '#FF9EBB',
    snoutColor: '#E9FBF0',
    catchphrase: 'Ribbit~ on my lily pad!',
    vibe: 'Chill & bubbly',
  },
  fox: {
    id: 'fox',
    name: 'Apricot Fox',
    emoji: '🦊',
    defaultColor: '#FFD8BE',
    furColor: '#F2945B',
    earInnerColor: '#FFF1E6',
    cheekColor: '#FF8A80',
    snoutColor: '#FFF8F2',
    catchphrase: 'Quick like a cozy fox!',
    vibe: 'Clever & bright',
  },
  panda: {
    id: 'panda',
    name: 'Boba Panda',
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
  ANIMALS.bear,
  ANIMALS.duck,
  ANIMALS.frog,
  ANIMALS.fox,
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
