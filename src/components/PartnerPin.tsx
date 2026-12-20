import React from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import {
  AnimalId,
  AvatarReaction,
  GroupType,
  MovementState,
  SpeechBubbleMessage,
} from '../types/models';
import { cozyColors, cozyRadii, cozyShadows } from '../theme/cozyTheme';
import { AnimalAvatar } from './AnimalAvatar';
import { SpeechBubble } from './SpeechBubble';

export interface PartnerPinProps {
  name: string;
  animal: AnimalId;
  color?: string;
  groupType: GroupType;
  batteryLevel?: number | null;
  isCharging?: boolean;
  movementState?: MovementState;
  reaction?: AvatarReaction;
  speechBubble?: SpeechBubbleMessage | null;
  moodEmoji?: string | null;
  isStale?: boolean;
  selected?: boolean;
  onPress?: () => void;
  onHoldOpenDashboard?: () => void;
  style?: ViewStyle;
}

function getMovementIcon(state: MovementState): string {
  switch (state) {
    case 'driving':
      return '🚗';
    case 'walking':
      return '🚶';
    case 'stationary':
    default:
      return '🛋️';
  }
}

export function getBatteryPillColors(
  batteryLevel: number | null | undefined,
  isCharging: boolean,
) {
  if (typeof batteryLevel !== 'number') {
    return {
      bg: cozyColors.surfaceMuted,
      text: cozyColors.textSecondary,
      border: cozyColors.border,
    };
  }
  if (batteryLevel <= 10) {
    return {
      bg: cozyColors.dangerSoft,
      text: cozyColors.dangerDeep,
      border: cozyColors.danger,
    };
  }
  if (batteryLevel <= 20) {
    return {
      bg: cozyColors.warningSoft,
      text: '#A85F0E',
      border: cozyColors.warning,
    };
  }
  if (isCharging) {
    return {
      bg: cozyColors.butterSoft,
      text: '#8F6200',
      border: cozyColors.butter,
    };
  }
  return {
    bg: cozyColors.successSoft,
    text: '#2B7D56',
    border: '#B8E8CE',
  };
}

export const PartnerPin: React.FC<PartnerPinProps> = ({
  name,
  animal,
  color,
  groupType,
  batteryLevel,
  isCharging = false,
  movementState = 'stationary',
  reaction,
  speechBubble,
  moodEmoji,
  isStale = false,
  selected = false,
  onPress,
  onHoldOpenDashboard,
  style,
}) => {
  const effectiveReaction: AvatarReaction =
    reaction ??
    (isStale
      ? 'sleepy'
      : typeof batteryLevel === 'number' && batteryLevel <= 15 && !isCharging
        ? 'low_battery'
        : isCharging
          ? 'charging'
          : movementState === 'driving'
            ? 'driving'
            : movementState === 'walking'
              ? 'walking'
              : 'idle');

  const batteryColors = getBatteryPillColors(batteryLevel, isCharging);
  const roundedBattery =
    typeof batteryLevel === 'number'
      ? Math.max(0, Math.min(100, Math.round(batteryLevel)))
      : null;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onHoldOpenDashboard}
      delayLongPress={500}
      style={[styles.pinContainer, style]}
    >
      {/* Optional floating speech bubble */}
      {speechBubble && (
        <View style={styles.speechWrap}>
          <SpeechBubble
            message={speechBubble}
            groupType={groupType}
            compact
          />
        </View>
      )}

      {/* Avatar circle with selected halo */}
      <View
        style={[
          styles.avatarHolder,
          selected && {
            borderColor:
              groupType === 'partner'
                ? cozyColors.partner
                : cozyColors.friends,
            borderWidth: 3,
          },
        ]}
      >
        <AnimalAvatar
          animal={animal}
          color={color}
          groupType={groupType}
          size={48}
          reaction={effectiveReaction}
          moodEmoji={moodEmoji}
          interactive={false}
        />
      </View>

      {/* Compact pill with name, movement icon, and battery % */}
      <View
        style={[
          styles.infoPill,
          selected && styles.infoPillSelected,
          isStale && styles.infoPillStale,
        ]}
      >
        <Text style={styles.movementIcon}>{getMovementIcon(movementState)}</Text>
        <Text numberOfLines={1} style={styles.nameText}>
          {name}
        </Text>

        {roundedBattery !== null && (
          <View
            style={[
              styles.batteryPill,
              {
                backgroundColor: batteryColors.bg,
                borderColor: batteryColors.border,
              },
            ]}
          >
            <Text style={[styles.batteryText, { color: batteryColors.text }]}>
              {isCharging ? '⚡' : ''}
              {roundedBattery}%
            </Text>
          </View>
        )}
      </View>

      {/* Map pin pointer dot */}
      <View
        style={[
          styles.pinTip,
          {
            backgroundColor:
              groupType === 'partner'
                ? cozyColors.partner
                : cozyColors.friends,
          },
        ]}
      />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  pinContainer: {
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  speechWrap: {
    marginBottom: 4,
  },
  avatarHolder: {
    borderRadius: 999,
    padding: 2,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  infoPill: {
    marginTop: -6,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.pill,
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 4,
    maxWidth: 175,
    ...cozyShadows.soft,
  },
  infoPillSelected: {
    borderColor: cozyColors.text,
  },
  infoPillStale: {
    opacity: 0.78,
  },
  movementIcon: {
    fontSize: 11,
  },
  nameText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: cozyColors.text,
    maxWidth: 76,
  },
  batteryPill: {
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: cozyRadii.pill,
    borderWidth: 1,
  },
  batteryText: {
    fontSize: 10,
    fontWeight: '800',
  },
  pinTip: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginTop: 2,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
});
