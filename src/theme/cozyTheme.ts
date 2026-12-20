import { GroupType } from '../types/models';

export const cozyColors = {
  // Warm cream & card surfaces
  canvas: '#FFF8F2',
  canvasWarm: '#FFF2E8',
  surface: '#FFFFFF',
  surfaceSoft: '#FFFDFB',
  surfaceMuted: '#FCEFE6',

  // Partner accent (blush pink)
  partner: '#FF9EBB',
  partnerSoft: '#FFE8F0',
  partnerMedium: '#FFB8CE',
  partnerDeep: '#D95D85',

  // Friend Circle accent (mint & sky)
  friends: '#7ED9C3',
  friendsSky: '#8EC5FC',
  friendsSoft: '#E6F9F3',
  friendsSkySoft: '#EAF4FF',
  friendsDeep: '#359B82',

  // Warm cocoa typography
  text: '#3D2C2E',
  textSecondary: '#7A6366',
  textMuted: '#A99396',
  textOnAccent: '#FFFFFF',

  // Borders & dividers
  border: '#F3E3DA',
  borderStrong: '#E8CFC2',

  // Semantic cozy tones
  success: '#6BCB9B',
  successSoft: '#E6F8EE',
  warning: '#F5A94E',
  warningSoft: '#FFF3DF',
  danger: '#EE6C6C',
  dangerSoft: '#FFE8E8',
  dangerDeep: '#C73E3E',
  lavender: '#C8B6FF',
  lavenderSoft: '#F3EEFF',
  butter: '#FFE194',
  butterSoft: '#FFF8E1',

  // Overlay & scrim
  scrim: 'rgba(61, 44, 46, 0.36)',
} as const;

export const cozyRadii = {
  xs: 10,
  sm: 14,
  md: 18,
  card: 24,
  xl: 28,
  pill: 999,
} as const;

export const cozySpacing = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 28,
} as const;

export const cozyShadows = {
  card: {
    shadowColor: '#3D2C2E',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 4,
  },
  soft: {
    shadowColor: '#3D2C2E',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  floating: {
    shadowColor: '#3D2C2E',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.14,
    shadowRadius: 20,
    elevation: 8,
  },
  bubble: {
    shadowColor: '#3D2C2E',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 5,
  },
} as const;

export const cozyTypography = {
  heroTitle: {
    fontSize: 28,
    fontWeight: '800' as const,
    color: cozyColors.text,
    letterSpacing: -0.4,
  },
  title: {
    fontSize: 22,
    fontWeight: '800' as const,
    color: cozyColors.text,
    letterSpacing: -0.2,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700' as const,
    color: cozyColors.text,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700' as const,
    color: cozyColors.text,
  },
  body: {
    fontSize: 14,
    fontWeight: '500' as const,
    color: cozyColors.text,
    lineHeight: 20,
  },
  caption: {
    fontSize: 12,
    fontWeight: '600' as const,
    color: cozyColors.textSecondary,
  },
  micro: {
    fontSize: 11,
    fontWeight: '700' as const,
    color: cozyColors.textMuted,
  },
} as const;

export interface GroupAccentPalette {
  primary: string;
  secondary: string;
  soft: string;
  deep: string;
  label: string;
}

export function getGroupAccent(groupType: GroupType): GroupAccentPalette {
  if (groupType === 'partner') {
    return {
      primary: cozyColors.partner,
      secondary: cozyColors.partnerMedium,
      soft: cozyColors.partnerSoft,
      deep: cozyColors.partnerDeep,
      label: 'Partner',
    };
  }
  return {
    primary: cozyColors.friends,
    secondary: cozyColors.friendsSky,
    soft: cozyColors.friendsSoft,
    deep: cozyColors.friendsDeep,
    label: 'Friend Circle',
  };
}

export const cozyTheme = {
  colors: cozyColors,
  radii: cozyRadii,
  spacing: cozySpacing,
  shadows: cozyShadows,
  typography: cozyTypography,
  getGroupAccent,
} as const;

export type CozyTheme = typeof cozyTheme;
