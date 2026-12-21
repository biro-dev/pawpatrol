import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { GroupType, SpeechBubbleMessage } from '../types/models';
import { cozyColors, cozyRadii, cozyShadows } from '../theme/cozyTheme';

export interface SpeechBubbleProps {
  message?: SpeechBubbleMessage | null;
  text?: string | null;
  emoji?: string;
  reason?: SpeechBubbleMessage['reason'];
  groupType?: GroupType;
  compact?: boolean;
  animated?: boolean;
  onPress?: () => void;
  style?: ViewStyle;
}

function getReasonColors(
  reason: SpeechBubbleMessage['reason'],
  groupType: GroupType,
) {
  switch (reason) {
    case 'buzz':
      return {
        bg: groupType === 'partner' ? cozyColors.partnerSoft : cozyColors.friendsSoft,
        border: groupType === 'partner' ? cozyColors.partner : cozyColors.friends,
      };
    case 'proximity':
      return {
        bg: cozyColors.butterSoft,
        border: cozyColors.warning,
      };
    case 'place':
      return {
        bg: cozyColors.friendsSkySoft,
        border: cozyColors.friendsSky,
      };
    case 'status':
    default:
      return {
        bg: cozyColors.surface,
        border: cozyColors.borderStrong,
      };
  }
}

export const SpeechBubble: React.FC<SpeechBubbleProps> = React.memo(({
  message,
  text,
  emoji,
  reason,
  groupType = 'partner',
  compact = false,
  animated = true,
  onPress,
  style,
}) => {
  const displayText = message?.text ?? text ?? null;
  const displayEmoji = message?.emoji ?? emoji;
  const displayReason = message?.reason ?? reason ?? 'status';

  const popAnim = useRef(new Animated.Value(animated ? 0 : 1)).current;

  useEffect(() => {
    if (!displayText) return;
    if (!animated) {
      popAnim.setValue(1);
      return;
    }
    popAnim.setValue(0);
    Animated.spring(popAnim, {
      toValue: 1,
      friction: 6,
      tension: 160,
      useNativeDriver: true,
    }).start();
  }, [displayText, animated, popAnim]);

  if (!displayText) {
    return null;
  }

  const palette = getReasonColors(displayReason, groupType);

  const scale = popAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.78, 1],
  });
  const translateY = popAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [8, 0],
  });

  const bubbleContent = (
    <>
      <View
        style={[
          styles.bubble,
          compact && styles.bubbleCompact,
          {
            backgroundColor: palette.bg,
            borderColor: palette.border,
          },
        ]}
      >
        {!!displayEmoji && (
          <Text style={[styles.emoji, compact && styles.emojiCompact]}>
            {displayEmoji}
          </Text>
        )}
        <Text
          numberOfLines={compact ? 2 : 3}
          style={[styles.text, compact && styles.textCompact]}
        >
          {displayText}
        </Text>
      </View>

      {/* Cute rounded-feeling triangle tail */}
      <View style={styles.tailWrapper}>
        <View
          style={[
            styles.tailBorder,
            { borderTopColor: palette.border },
          ]}
        />
        <View
          style={[
            styles.tailFill,
            { borderTopColor: palette.bg },
          ]}
        />
      </View>
    </>
  );

  const bubbleInner = animated ? (
    <Animated.View
      style={[
        styles.container,
        {
          opacity: popAnim,
          transform: [{ scale }, { translateY }],
        },
        style,
      ]}
    >
      {bubbleContent}
    </Animated.View>
  ) : (
    <View style={[styles.container, style]}>{bubbleContent}</View>
  );

  if (onPress) {
    return <Pressable onPress={onPress}>{bubbleInner}</Pressable>;
  }
  return bubbleInner;
});

SpeechBubble.displayName = 'SpeechBubble';

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    maxWidth: 230,
  },
  bubble: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: cozyRadii.md,
    borderWidth: 1.5,
    gap: 6,
    ...cozyShadows.bubble,
  },
  bubbleCompact: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: cozyRadii.sm,
    maxWidth: 175,
  },
  emoji: {
    fontSize: 15,
  },
  emojiCompact: {
    fontSize: 13,
  },
  text: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.text,
    lineHeight: 17,
    flexShrink: 1,
  },
  textCompact: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  tailWrapper: {
    width: 14,
    height: 8,
    alignItems: 'center',
    marginTop: -1.5,
  },
  tailBorder: {
    position: 'absolute',
    top: 0,
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  tailFill: {
    position: 'absolute',
    top: -1.5,
    width: 0,
    height: 0,
    borderLeftWidth: 5.5,
    borderRightWidth: 5.5,
    borderTopWidth: 6.5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
});
