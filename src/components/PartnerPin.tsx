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
import { getActivityMeta } from '../utils/movement';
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
  statusPresetKey?: string | null;
  reaction?: AvatarReaction;
  speechBubble?: SpeechBubbleMessage | null;
  moodEmoji?: string | null;
  isStale?: boolean;
  selected?: boolean;
  onPress?: () => void;
  onHoldOpenDashboard?: () => void;
  style?: ViewStyle;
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

export const PartnerPin: React.FC<PartnerPinProps> = React.memo(({
  name,
  animal,
  color,
  groupType,
  batteryLevel,
  isCharging = false,
  movementState = 'stationary',
  statusPresetKey = null,
  reaction,
  speechBubble,
  moodEmoji,
  isStale = false,
  selected = false,
  onPress,
  onHoldOpenDashboard,
  style,
}) => {
  const activity = getActivityMeta(movementState, {
    isStale,
    statusPresetKey,
    statusEmoji: moodEmoji,
  });

  const effectiveReaction: AvatarReaction =
    reaction ??
    (activity.state === 'sleeping'
      ? 'sleepy'
      : typeof batteryLevel === 'number' && batteryLevel <= 15 && !isCharging
        ? 'low_battery'
        : isCharging
          ? 'charging'
          : activity.state === 'driving'
            ? 'driving'
            : activity.state === 'running'
              ? 'running'
              : activity.state === 'walking'
                ? 'walking'
                : activity.state === 'gaming'
                  ? 'gaming'
                  : activity.state === 'using_phone'
                    ? 'using_phone'
                    : 'idle');

  const topRightBadge =
    effectiveReaction === 'sos'
      ? { icon: '🆘', bg: cozyColors.danger, border: '#FFFFFF' }
      : effectiveReaction === 'buzzed'
        ? {
            icon: '💗',
            bg: cozyColors.partnerSoft,
            border: cozyColors.partner,
          }
        : {
            icon: activity.icon,
            bg: activity.bg,
            border: activity.border,
          };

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
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${activity.label}`}
      style={[styles.pinContainer, style]}
    >
      {/* Optional floating speech bubble */}
      {speechBubble && (
        <View style={styles.speechWrap}>
          <SpeechBubble
            message={speechBubble}
            groupType={groupType}
            compact
            animated={false}
          />
        </View>
      )}

      {/* Avatar circle with selected halo + single prioritized top-right badge */}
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
          showReactionBadge={false}
        />
        <View
          style={[
            styles.activityBadge,
            {
              backgroundColor: topRightBadge.bg,
              borderColor: topRightBadge.border,
            },
          ]}
        >
          <Text style={styles.activityBadgeIcon}>{topRightBadge.icon}</Text>
        </View>
      </View>

      {/* Compact pill with name, live activity, and battery % */}
      <View
        style={[
          styles.infoPill,
          selected && styles.infoPillSelected,
          isStale && styles.infoPillStale,
        ]}
      >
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

      {/* Small live activity label right beneath the name pill */}
      <View
        style={[
          styles.activityTag,
          {
            backgroundColor: activity.bg,
            borderColor: activity.border,
          },
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.activityTagText, { color: activity.textColor }]}
        >
          {activity.shortLabel}
        </Text>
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
});

PartnerPin.displayName = 'PartnerPin';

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
    position: 'relative',
  },
  activityBadge: {
    position: 'absolute',
    top: -3,
    right: -5,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    ...cozyShadows.soft,
  },
  activityBadgeIcon: {
    fontSize: 11.5,
  },
  activityTag: {
    marginTop: 2,
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: cozyRadii.pill,
    borderWidth: 1,
    ...cozyShadows.soft,
  },
  activityTagText: {
    fontSize: 9.5,
    fontWeight: '800',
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
