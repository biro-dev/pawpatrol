import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { AnimalId, AvatarReaction, GroupType } from '../types/models';
import { getAnimalMeta, getMascotSprite, MascotPose } from '../constants/animals';
import { cozyColors, cozyShadows } from '../theme/cozyTheme';

export interface AnimalAvatarProps {
  animal: AnimalId;
  color?: string;
  groupType?: GroupType;
  size?: number;
  reaction?: AvatarReaction;
  memberCount?: number;
  moodEmoji?: string | null;
  onTap?: () => void;
  onHoldOpenDashboard?: () => void;
  interactive?: boolean;
  showRing?: boolean;
  showReactionBadge?: boolean;
  style?: ViewStyle;
  testID?: string;
}

const HOLD_DURATION_MS = 500;

interface ReactionBadgeSpec {
  text: string;
  bg: string;
  textColor: string;
}

function getReactionBadge(reaction: AvatarReaction): ReactionBadgeSpec | null {
  // Only show urgent SOS badge — let the mascot's own face & expression show emotions cleanly!
  if (reaction === 'sos') {
    return { text: '🆘', bg: cozyColors.danger, textColor: '#FFFFFF' };
  }
  return null;
}

function resolveInAppMascotPose(
  reaction: AvatarReaction,
  isHappyTap: boolean,
): MascotPose {
  if (isHappyTap || reaction === 'tap_happy' || reaction === 'buzzed') {
    return 'happy';
  }
  switch (reaction) {
    case 'sleepy':
      return 'sleep';
    case 'love':
      return 'love';
    case 'sad':
    case 'low_battery':
      return 'sad';
    case 'angry':
      return 'angry';
    case 'shy':
      return 'shy';
    case 'sos':
      return 'surprised';
    case 'using_phone':
      return 'phone';
    case 'gaming':
      return 'gaming';
    case 'driving':
      return 'driving';
    case 'walking':
      return 'walking';
    case 'running':
      return 'running';
    case 'working':
      return 'working';
    default:
      return 'idle';
  }
}

export const AnimalAvatar: React.FC<AnimalAvatarProps> = React.memo(({
  animal,
  color,
  groupType = 'partner',
  size = 72,
  reaction = 'idle',
  memberCount,
  moodEmoji,
  onTap,
  onHoldOpenDashboard,
  interactive = true,
  showRing = true,
  showReactionBadge = true,
  style,
  testID,
}) => {
  const meta = getAnimalMeta(animal);
  const bgColor = color ?? meta.defaultColor;
  const ringColor =
    reaction === 'sos'
      ? cozyColors.danger
      : groupType === 'partner'
        ? cozyColors.partner
        : cozyColors.friends;
  const secondaryRingColor =
    groupType === 'circle' ? cozyColors.friendsSky : cozyColors.partnerMedium;

  const [isHappyTap, setIsHappyTap] = useState(false);

  // Tap bounce + wiggle animations
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const rotateAnim = useRef(new Animated.Value(0)).current;
  const holdChargeAnim = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const walkBobAnim = useRef(new Animated.Value(0)).current;

  // Floating particles on tap
  const particleProgress = useRef(new Animated.Value(0)).current;
  const [showParticles, setShowParticles] = useState(false);

  const holdAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const longPressFiredRef = useRef(false);
  const happyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevReactionRef = useRef<AvatarReaction>(reaction);

  // Smooth spring micro-pop whenever the mascot's expression/mood changes
  useEffect(() => {
    if (prevReactionRef.current === reaction) return;
    prevReactionRef.current = reaction;
    Animated.sequence([
      Animated.timing(scaleAnim, {
        toValue: 0.92,
        duration: 70,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 5,
        tension: 190,
        useNativeDriver: true,
      }),
    ]).start();
  }, [reaction, scaleAnim]);

  // Ambient reaction animations (walking bob, buzzed/sos pulse)
  useEffect(() => {
    if (reaction === 'sos' || reaction === 'buzzed') {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: reaction === 'sos' ? 550 : 850,
            easing: Easing.out(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 0,
            duration: 150,
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
      return () => {
        loop.stop();
        pulseAnim.setValue(0);
      };
    }
    pulseAnim.setValue(0);
    return undefined;
  }, [reaction, pulseAnim]);

  useEffect(() => {
    if (reaction === 'walking' || reaction === 'running') {
      const halfDuration = reaction === 'running' ? 230 : 360;
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(walkBobAnim, {
            toValue: reaction === 'running' ? -4.5 : -3.5,
            duration: halfDuration,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(walkBobAnim, {
            toValue: 0,
            duration: halfDuration,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
      return () => {
        loop.stop();
        walkBobAnim.setValue(0);
      };
    }
    walkBobAnim.setValue(0);
    return undefined;
  }, [reaction, walkBobAnim]);

  useEffect(() => {
    return () => {
      if (happyTimerRef.current) {
        clearTimeout(happyTimerRef.current);
      }
    };
  }, []);

  const playTapAnimation = () => {
    setIsHappyTap(true);
    setShowParticles(true);
    particleProgress.setValue(0);

    if (happyTimerRef.current) {
      clearTimeout(happyTimerRef.current);
    }
    happyTimerRef.current = setTimeout(() => {
      setIsHappyTap(false);
    }, 850);

    Animated.parallel([
      Animated.sequence([
        Animated.spring(scaleAnim, {
          toValue: 1.15,
          friction: 4,
          tension: 180,
          useNativeDriver: true,
        }),
        Animated.spring(scaleAnim, {
          toValue: 1,
          friction: 5,
          tension: 140,
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.timing(rotateAnim, {
          toValue: -1,
          duration: 75,
          useNativeDriver: true,
        }),
        Animated.timing(rotateAnim, {
          toValue: 1,
          duration: 120,
          useNativeDriver: true,
        }),
        Animated.timing(rotateAnim, {
          toValue: -0.5,
          duration: 95,
          useNativeDriver: true,
        }),
        Animated.timing(rotateAnim, {
          toValue: 0,
          duration: 95,
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(particleProgress, {
        toValue: 1,
        duration: 820,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]).start(() => {
      setShowParticles(false);
    });
  };

  const handlePressIn = () => {
    if (!interactive) return;
    longPressFiredRef.current = false;

    if (onHoldOpenDashboard) {
      holdChargeAnim.setValue(0);
      holdAnimRef.current = Animated.parallel([
        Animated.timing(holdChargeAnim, {
          toValue: 1,
          duration: HOLD_DURATION_MS,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(scaleAnim, {
          toValue: 1.1,
          duration: HOLD_DURATION_MS,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]);
      holdAnimRef.current.start();
    }
  };

  const handlePressOut = () => {
    if (!interactive) return;
    if (holdAnimRef.current) {
      holdAnimRef.current.stop();
      holdAnimRef.current = null;
    }
    Animated.parallel([
      Animated.timing(holdChargeAnim, {
        toValue: 0,
        duration: 160,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6,
        useNativeDriver: true,
      }),
    ]).start();
  };

  const handlePress = () => {
    if (!interactive || longPressFiredRef.current) return;
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {
      // Haptics unavailable in test/web environments
    }
    playTapAnimation();
    onTap?.();
  };

  const handleLongPress = () => {
    if (!interactive || !onHoldOpenDashboard) return;
    longPressFiredRef.current = true;
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {
      // Haptics unavailable in test/web environments
    }
    Animated.sequence([
      Animated.spring(scaleAnim, {
        toValue: 1.18,
        friction: 5,
        useNativeDriver: true,
      }),
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: 6,
        useNativeDriver: true,
      }),
    ]).start();
    onHoldOpenDashboard();
  };

  const rotateInterpolate = rotateAnim.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-10deg', '10deg'],
  });

  const pulseScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.38],
  });
  const pulseOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.6, 0],
  });

  const chargeRingScale = holdChargeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.96, 1.18],
  });
  const chargeRingOpacity = holdChargeAnim.interpolate({
    inputRange: [0, 0.15, 1],
    outputRange: [0, 0.85, 1],
  });

  const badge = showReactionBadge ? getReactionBadge(reaction) : null;
  const ringPadding = showRing ? Math.max(3, Math.round(size * 0.06)) : 0;
  const outerSize = size + ringPadding * 2;
  const badgeFontSize = Math.max(10, Math.round(size * 0.17));

  const particleIcons =
    groupType === 'partner' ? ['💖', '✨', '💕'] : ['✨', '💚', '🐾'];

  const avatarContent = (
    <View
      style={[
        styles.wrapper,
        { width: outerSize, height: outerSize },
        style,
      ]}
    >
      {/* Ambient pulse halo for SOS or Buzzed */}
      {(reaction === 'sos' || reaction === 'buzzed') && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.haloRing,
            {
              width: outerSize,
              height: outerSize,
              borderRadius: outerSize / 2,
              borderColor:
                reaction === 'sos' ? cozyColors.danger : cozyColors.partner,
              transform: [{ scale: pulseScale }],
              opacity: pulseOpacity,
            },
          ]}
        />
      )}

      {/* Hold-to-open charge ring */}
      {onHoldOpenDashboard && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.chargeRing,
            {
              width: outerSize + 8,
              height: outerSize + 8,
              borderRadius: (outerSize + 8) / 2,
              borderColor: secondaryRingColor,
              transform: [{ scale: chargeRingScale }],
              opacity: chargeRingOpacity,
            },
          ]}
        />
      )}

      {/* Floating tap particles */}
      {showParticles && (
        <View
          pointerEvents="none"
          style={[styles.particlesContainer, { width: outerSize + 24 }]}
        >
          {particleIcons.map((icon, idx) => {
            const xOffset = idx === 0 ? -18 : idx === 1 ? 0 : 18;
            const yTravel = idx === 1 ? -34 : -26;
            const translateY = particleProgress.interpolate({
              inputRange: [0, 1],
              outputRange: [4, yTravel],
            });
            const opacity = particleProgress.interpolate({
              inputRange: [0, 0.25, 0.75, 1],
              outputRange: [0, 1, 0.9, 0],
            });
            const scale = particleProgress.interpolate({
              inputRange: [0, 0.4, 1],
              outputRange: [0.4, 1.15, 0.85],
            });

            return (
              <Animated.Text
                key={idx}
                style={[
                  styles.particle,
                  {
                    transform: [
                      { translateX: xOffset },
                      { translateY },
                      { scale },
                    ],
                    opacity,
                  },
                ]}
              >
                {icon}
              </Animated.Text>
            );
          })}
        </View>
      )}

      {/* Animated avatar body */}
      <Animated.View
        style={[
          styles.avatarRing,
          showRing && cozyShadows.bubble,
          {
            width: outerSize,
            height: outerSize,
            borderRadius: outerSize / 2,
            padding: ringPadding,
            backgroundColor: showRing ? ringColor : 'transparent',
            borderWidth: showRing && groupType === 'circle' ? 2 : 0,
            borderColor: cozyColors.friendsSky,
            transform: [
              { translateY: walkBobAnim },
              { scale: scaleAnim },
              { rotate: rotateInterpolate },
            ],
          },
        ]}
      >
        <View
          style={[
            styles.innerCircle,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: bgColor,
            },
          ]}
        >
          <Image
            source={getMascotSprite(
              animal,
              resolveInAppMascotPose(reaction, isHappyTap),
            )}
            fadeDuration={0}
            style={{
              width: Math.round(size * 0.92),
              height: Math.round(size * 0.92),
            }}
            resizeMode="contain"
          />
        </View>
      </Animated.View>

      {/* Urgent SOS badge only (expressions & emotions are shown directly on the mascot's face) */}
      {badge && (
        <View
          pointerEvents="none"
          style={[
            styles.reactionBadge,
            {
              backgroundColor: badge.bg,
              minWidth: Math.max(20, size * 0.32),
              height: Math.max(20, size * 0.32),
              borderRadius: Math.max(10, size * 0.16),
            },
          ]}
        >
          <Text
            style={[
              styles.reactionText,
              { color: badge.textColor, fontSize: badgeFontSize },
            ]}
          >
            {badge.text}
          </Text>
        </View>
      )}

      {/* Friend Circle member count badge (bottom-right) */}
      {groupType === 'circle' && typeof memberCount === 'number' && memberCount > 0 && (
        <View pointerEvents="none" style={styles.countBadge}>
          <Text style={styles.countBadgeText}>
            {memberCount > 9 ? '9+' : memberCount}
          </Text>
        </View>
      )}
    </View>
  );

  if (!interactive) {
    return <View testID={testID}>{avatarContent}</View>;
  }

  return (
    <Pressable
      testID={testID}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onLongPress={onHoldOpenDashboard ? handleLongPress : undefined}
      delayLongPress={HOLD_DURATION_MS}
      accessibilityRole="button"
      accessibilityLabel={`${meta.name} avatar`}
      accessibilityHint={
        onHoldOpenDashboard
          ? 'Tap to say hi, or hold to open PawPing dashboard'
          : 'Tap to wiggle'
      }
    >
      {avatarContent}
    </Pressable>
  );
});

AnimalAvatar.displayName = 'AnimalAvatar';

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  haloRing: {
    position: 'absolute',
    borderWidth: 3,
  },
  chargeRing: {
    position: 'absolute',
    borderWidth: 3.5,
  },
  avatarRing: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  innerCircle: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: cozyColors.surface,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  particlesContainer: {
    position: 'absolute',
    top: -10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    zIndex: 20,
  },
  particle: {
    position: 'absolute',
    fontSize: 15,
  },
  reactionBadge: {
    position: 'absolute',
    top: -3,
    right: -4,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    ...cozyShadows.soft,
  },
  reactionText: {
    fontWeight: '800',
  },
  moodBadge: {
    position: 'absolute',
    top: -3,
    left: -4,
    backgroundColor: cozyColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: cozyColors.border,
    ...cozyShadows.soft,
  },
  countBadge: {
    position: 'absolute',
    bottom: -2,
    right: -3,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 5,
    backgroundColor: cozyColors.friendsSky,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    ...cozyShadows.soft,
  },
  countBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: cozyColors.text,
  },
});
