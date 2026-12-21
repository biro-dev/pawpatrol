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
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  Stop,
} from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { AnimalId, AvatarReaction, GroupType } from '../types/models';
import { getAnimalMeta, getMascotSprite } from '../constants/animals';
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
  style?: ViewStyle;
  testID?: string;
}

const HOLD_DURATION_MS = 500;
const EYE_COLOR = '#3D2C2E';

interface FaceSvgProps {
  animal: AnimalId;
  bgColor: string;
  reaction: AvatarReaction;
  isHappyTap: boolean;
}

const AnimalFaceSvg: React.FC<FaceSvgProps> = ({
  animal,
  bgColor,
  reaction,
  isHappyTap,
}) => {
  const meta = getAnimalMeta(animal);
  const sleepy = reaction === 'sleepy';
  const happy = isHappyTap || reaction === 'tap_happy' || reaction === 'buzzed';

  const renderEyes = (
    leftX: number,
    rightX: number,
    y: number,
    r = 4.2,
  ) => {
    if (sleepy) {
      return (
        <G>
          <Path
            d={`M ${leftX - 5} ${y} Q ${leftX} ${y + 4.5} ${leftX + 5} ${y}`}
            stroke={EYE_COLOR}
            strokeWidth={2.5}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d={`M ${rightX - 5} ${y} Q ${rightX} ${y + 4.5} ${rightX + 5} ${y}`}
            stroke={EYE_COLOR}
            strokeWidth={2.5}
            strokeLinecap="round"
            fill="none"
          />
        </G>
      );
    }

    if (happy) {
      return (
        <G>
          <Path
            d={`M ${leftX - 5} ${y + 1.5} Q ${leftX} ${y - 4.5} ${leftX + 5} ${y + 1.5}`}
            stroke={EYE_COLOR}
            strokeWidth={2.6}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d={`M ${rightX - 5} ${y + 1.5} Q ${rightX} ${y - 4.5} ${rightX + 5} ${y + 1.5}`}
            stroke={EYE_COLOR}
            strokeWidth={2.6}
            strokeLinecap="round"
            fill="none"
          />
        </G>
      );
    }

    return (
      <G>
        <Circle cx={leftX} cy={y} r={r} fill={EYE_COLOR} />
        <Circle cx={leftX - 1.4} cy={y - 1.5} r={1.5} fill="#FFFFFF" />
        <Circle cx={leftX + 1.3} cy={y + 1.4} r={0.8} fill="#FFFFFF" />
        <Circle cx={rightX} cy={y} r={r} fill={EYE_COLOR} />
        <Circle cx={rightX - 1.4} cy={y - 1.5} r={1.5} fill="#FFFFFF" />
        <Circle cx={rightX + 1.3} cy={y + 1.4} r={0.8} fill="#FFFFFF" />
      </G>
    );
  };

  const renderCheeks = (leftX: number, rightX: number, y: number, rx = 6.5, ry = 4) => (
    <G opacity={0.78}>
      <Ellipse cx={leftX} cy={y} rx={rx} ry={ry} fill={meta.cheekColor} />
      <Ellipse cx={rightX} cy={y} rx={rx} ry={ry} fill={meta.cheekColor} />
    </G>
  );

  const renderCuteSmile = (cx: number, y: number) => (
    <Path
      d={`M ${cx - 5.5} ${y} Q ${cx - 2.5} ${y + 4} ${cx} ${y + 0.5} Q ${cx + 2.5} ${y + 4} ${cx + 5.5} ${y}`}
      stroke={EYE_COLOR}
      strokeWidth={2.1}
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
  );

  const renderAnimal = () => {
    switch (animal) {
      case 'bunny':
        return (
          <G>
            {/* Tall bunny ears */}
            <Ellipse
              cx={36}
              cy={24}
              rx={8.5}
              ry={18}
              rotation={-12}
              originX={36}
              originY={24}
              fill={meta.furColor}
              stroke="#EED9E0"
              strokeWidth={1.2}
            />
            <Ellipse
              cx={36}
              cy={25}
              rx={4.5}
              ry={12}
              rotation={-12}
              originX={36}
              originY={25}
              fill={meta.earInnerColor}
            />
            <Ellipse
              cx={64}
              cy={24}
              rx={8.5}
              ry={18}
              rotation={12}
              originX={64}
              originY={24}
              fill={meta.furColor}
              stroke="#EED9E0"
              strokeWidth={1.2}
            />
            <Ellipse
              cx={64}
              cy={25}
              rx={4.5}
              ry={12}
              rotation={12}
              originX={64}
              originY={25}
              fill={meta.earInnerColor}
            />
            {/* Chubby head */}
            <Ellipse cx={50} cy={60} rx={27} ry={24} fill={meta.furColor} />
            {renderCheeks(32, 68, 63)}
            {renderEyes(39, 61, 56)}
            {/* Tiny pink nose & smile */}
            <Ellipse cx={50} cy={62} rx={3.3} ry={2.4} fill="#FF8FB1" />
            {renderCuteSmile(50, 65)}
          </G>
        );

      case 'cat':
        return (
          <G>
            {/* Pointy ears */}
            <Path
              d="M 24 48 L 28 21 L 45 36 Z"
              fill={meta.furColor}
              stroke="#F0D8C8"
              strokeWidth={1.2}
              strokeLinejoin="round"
            />
            <Path d="M 28 43 L 30 27 L 41 37 Z" fill={meta.earInnerColor} />
            <Path
              d="M 76 48 L 72 21 L 55 36 Z"
              fill={meta.furColor}
              stroke="#F0D8C8"
              strokeWidth={1.2}
              strokeLinejoin="round"
            />
            <Path d="M 72 43 L 70 27 L 59 37 Z" fill={meta.earInnerColor} />
            {/* Head */}
            <Ellipse cx={50} cy={57} rx={28} ry={25} fill={meta.furColor} />
            {/* Forehead stripes */}
            <Path
              d="M 45 34 L 46 41 M 50 33 L 50 42 M 55 34 L 54 41"
              stroke="#EAB48E"
              strokeWidth={2.3}
              strokeLinecap="round"
            />
            {renderCheeks(31, 69, 61)}
            {renderEyes(38, 62, 54)}
            {/* Whiskers */}
            <Line x1={18} y1={58} x2={28} y2={60} stroke="#C9A89B" strokeWidth={1.7} strokeLinecap="round" />
            <Line x1={18} y1={64} x2={28} y2={63.5} stroke="#C9A89B" strokeWidth={1.7} strokeLinecap="round" />
            <Line x1={82} y1={58} x2={72} y2={60} stroke="#C9A89B" strokeWidth={1.7} strokeLinecap="round" />
            <Line x1={82} y1={64} x2={72} y2={63.5} stroke="#C9A89B" strokeWidth={1.7} strokeLinecap="round" />
            {/* Pink triangle nose */}
            <Path d="M 47 59.5 L 53 59.5 L 50 63 Z" fill="#FF8FA3" />
            {renderCuteSmile(50, 64)}
          </G>
        );

      case 'shiba':
        return (
          <G>
            {/* Perky ears */}
            <Path d="M 24 47 L 26 22 L 44 35 Z" fill={meta.furColor} strokeLinejoin="round" />
            <Path d="M 28 42 L 29 28 L 40 36 Z" fill={meta.earInnerColor} />
            <Path d="M 76 47 L 74 22 L 56 35 Z" fill={meta.furColor} strokeLinejoin="round" />
            <Path d="M 72 42 L 71 28 L 60 36 Z" fill={meta.earInnerColor} />
            {/* Head */}
            <Ellipse cx={50} cy={57} rx={28} ry={25} fill={meta.furColor} />
            {/* Cream shiba cheek mask */}
            <Path
              d="M 23 59 Q 35 52 50 56 Q 65 52 77 59 Q 76 81 50 82 Q 24 81 23 59 Z"
              fill={meta.snoutColor}
            />
            {/* Signature shiba eyebrow dots */}
            <Ellipse cx={39} cy={45} rx={3.5} ry={2.2} fill={meta.snoutColor} />
            <Ellipse cx={61} cy={45} rx={3.5} ry={2.2} fill={meta.snoutColor} />
            {renderCheeks(30, 70, 62, 6, 3.6)}
            {renderEyes(38, 62, 53)}
            {/* Nose + smile */}
            <Ellipse cx={50} cy={60} rx={4} ry={3} fill={EYE_COLOR} />
            {renderCuteSmile(50, 64)}
          </G>
        );

      case 'bear':
        return (
          <G>
            {/* Round bear ears */}
            <Circle cx={28} cy={34} r={11} fill={meta.furColor} />
            <Circle cx={28} cy={34} r={6} fill={meta.earInnerColor} />
            <Circle cx={72} cy={34} r={11} fill={meta.furColor} />
            <Circle cx={72} cy={34} r={6} fill={meta.earInnerColor} />
            {/* Round head */}
            <Circle cx={50} cy={56} r={27} fill={meta.furColor} />
            {/* Cream snout */}
            <Ellipse cx={50} cy={63} rx={13} ry={10} fill={meta.snoutColor} />
            {renderCheeks(30, 70, 61, 5.8, 3.6)}
            {renderEyes(38, 62, 52, 4)}
            {/* Bear nose */}
            <Ellipse cx={50} cy={59.5} rx={4.4} ry={3.2} fill={EYE_COLOR} />
            {renderCuteSmile(50, 64)}
          </G>
        );

      case 'duck':
        return (
          <G>
            {/* Cute top feather tuft */}
            <Path
              d="M 46 31 Q 44 19 52 24 Q 56 17 58 30"
              fill={meta.furColor}
              stroke="#F0C74F"
              strokeWidth={1.4}
              strokeLinecap="round"
            />
            {/* Round sunny duck head */}
            <Circle cx={50} cy={56} r={27} fill={meta.furColor} />
            {renderCheeks(30, 70, 60, 6.5, 4)}
            {renderEyes(38, 62, 52)}
            {/* Plump orange beak */}
            <Ellipse cx={50} cy={62.5} rx={9.5} ry={5.5} fill={meta.snoutColor} />
            <Path
              d="M 43 62.5 Q 50 66.5 57 62.5"
              stroke="#D97324"
              strokeWidth={1.8}
              strokeLinecap="round"
              fill="none"
            />
          </G>
        );

      case 'frog':
        return (
          <G>
            {/* Big frog eye bumps */}
            <Circle cx={34} cy={38} r={12.5} fill={meta.furColor} />
            <Circle cx={66} cy={38} r={12.5} fill={meta.furColor} />
            {/* Wide frog head */}
            <Ellipse cx={50} cy={59} rx={29} ry={22} fill={meta.furColor} />
            {/* Soft chin tint */}
            <Ellipse cx={50} cy={69} rx={18} ry={8} fill={meta.snoutColor} opacity={0.75} />
            {/* Eye whites inside bumps */}
            <Circle cx={34} cy={38} r={8} fill="#FFFFFF" />
            <Circle cx={66} cy={38} r={8} fill="#FFFFFF" />
            {renderEyes(34, 66, 38, 4.4)}
            {renderCheeks(29, 71, 59, 6.8, 4.2)}
            {/* Big happy frog smile */}
            <Path
              d="M 39 59 Q 50 67.5 61 59"
              stroke={EYE_COLOR}
              strokeWidth={2.3}
              strokeLinecap="round"
              fill="none"
            />
          </G>
        );

      case 'fox':
        return (
          <G>
            {/* Large fox ears */}
            <Path d="M 22 48 L 23 19 L 44 35 Z" fill={meta.furColor} strokeLinejoin="round" />
            <Path d="M 23 19 L 31 25 L 22 30 Z" fill="#5A3E36" />
            <Path d="M 27 42 L 28 28 L 40 36 Z" fill={meta.earInnerColor} />
            <Path d="M 78 48 L 77 19 L 56 35 Z" fill={meta.furColor} strokeLinejoin="round" />
            <Path d="M 77 19 L 69 25 L 78 30 Z" fill="#5A3E36" />
            <Path d="M 73 42 L 72 28 L 60 36 Z" fill={meta.earInnerColor} />
            {/* Head */}
            <Ellipse cx={50} cy={57} rx={28} ry={24} fill={meta.furColor} />
            {/* White cheek flares */}
            <Path
              d="M 22 57 Q 34 55 44 65 Q 50 72 56 65 Q 66 55 78 57 Q 75 80 50 81 Q 25 80 22 57 Z"
              fill={meta.snoutColor}
            />
            {renderCheeks(31, 69, 62, 5.5, 3.4)}
            {renderEyes(38, 62, 53)}
            <Path d="M 46.5 60 L 53.5 60 L 50 64.5 Z" fill={EYE_COLOR} />
            {renderCuteSmile(50, 65.5)}
          </G>
        );

      case 'panda':
        return (
          <G>
            {/* Charcoal round ears */}
            <Circle cx={28} cy={33} r={10.5} fill="#463A3D" />
            <Circle cx={72} cy={33} r={10.5} fill="#463A3D" />
            {/* White round head */}
            <Circle cx={50} cy={56} r={27} fill={meta.furColor} />
            {/* Tilted dark eye patches */}
            <Ellipse
              cx={37}
              cy={54}
              rx={8.5}
              ry={7}
              rotation={-18}
              originX={37}
              originY={54}
              fill="#463A3D"
            />
            <Ellipse
              cx={63}
              cy={54}
              rx={8.5}
              ry={7}
              rotation={18}
              originX={63}
              originY={54}
              fill="#463A3D"
            />
            {/* Bright eyes inside patches */}
            {sleepy ? (
              <G>
                <Path
                  d="M 33 54 Q 37 57.5 41 54"
                  stroke="#FFFFFF"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  fill="none"
                />
                <Path
                  d="M 59 54 Q 63 57.5 67 54"
                  stroke="#FFFFFF"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  fill="none"
                />
              </G>
            ) : happy ? (
              <G>
                <Path
                  d="M 33 55 Q 37 50.5 41 55"
                  stroke="#FFFFFF"
                  strokeWidth={2.3}
                  strokeLinecap="round"
                  fill="none"
                />
                <Path
                  d="M 59 55 Q 63 50.5 67 55"
                  stroke="#FFFFFF"
                  strokeWidth={2.3}
                  strokeLinecap="round"
                  fill="none"
                />
              </G>
            ) : (
              <G>
                <Circle cx={37} cy={53.5} r={3.2} fill="#1E181A" />
                <Circle cx={35.8} cy={52.2} r={1.4} fill="#FFFFFF" />
                <Circle cx={63} cy={53.5} r={3.2} fill="#1E181A" />
                <Circle cx={61.8} cy={52.2} r={1.4} fill="#FFFFFF" />
              </G>
            )}
            {renderCheeks(29, 71, 63, 6, 3.6)}
            <Ellipse cx={50} cy={61} rx={4} ry={2.8} fill="#463A3D" />
            {renderCuteSmile(50, 64.5)}
          </G>
        );
    }
  };

  return (
    <Svg width="100%" height="100%" viewBox="0 0 100 100">
      <Defs>
        <LinearGradient id="circleRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor={cozyColors.friends} />
          <Stop offset="100%" stopColor={cozyColors.friendsSky} />
        </LinearGradient>
      </Defs>
      <Circle cx={50} cy={50} r={47} fill={bgColor} />
      {renderAnimal()}
    </Svg>
  );
};

interface ReactionBadgeSpec {
  text: string;
  bg: string;
  textColor: string;
}

function getReactionBadge(reaction: AvatarReaction): ReactionBadgeSpec | null {
  switch (reaction) {
    case 'sleepy':
      return { text: 'zZz', bg: cozyColors.lavenderSoft, textColor: '#6B52B5' };
    case 'walking':
      return { text: '👟', bg: cozyColors.friendsSoft, textColor: cozyColors.friendsDeep };
    case 'driving':
      return { text: '🚗', bg: cozyColors.friendsSkySoft, textColor: '#3B78C4' };
    case 'low_battery':
      return { text: '💧', bg: cozyColors.warningSoft, textColor: '#B56B14' };
    case 'charging':
      return { text: '⚡', bg: cozyColors.butterSoft, textColor: '#A16E00' };
    case 'buzzed':
      return { text: '💗', bg: cozyColors.partnerSoft, textColor: cozyColors.partnerDeep };
    case 'sos':
      return { text: '🆘', bg: cozyColors.danger, textColor: '#FFFFFF' };
    default:
      return null;
  }
}

export const AnimalAvatar: React.FC<AnimalAvatarProps> = ({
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
    if (reaction === 'walking') {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(walkBobAnim, {
            toValue: -3.5,
            duration: 360,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(walkBobAnim, {
            toValue: 0,
            duration: 360,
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

  const badge = getReactionBadge(reaction);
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
              isHappyTap || reaction === 'tap_happy' || reaction === 'buzzed',
            )}
            style={{
              width: Math.round(size * 0.9),
              height: Math.round(size * 0.9),
            }}
            resizeMode="contain"
          />
        </View>
      </Animated.View>

      {/* Reaction badge (top-right) */}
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

      {/* Optional mood emoji badge (top-left) */}
      {!!moodEmoji && (
        <View
          pointerEvents="none"
          style={[
            styles.moodBadge,
            {
              width: Math.max(20, size * 0.32),
              height: Math.max(20, size * 0.32),
              borderRadius: Math.max(10, size * 0.16),
            },
          ]}
        >
          <Text style={{ fontSize: badgeFontSize }}>{moodEmoji}</Text>
        </View>
      )}

      {/* Friend Circle member count badge (bottom-right) */}
      {groupType === 'circle' && typeof memberCount === 'number' && memberCount > 0 && (
        <View pointerEvents="none" style={styles.countBadge}>
          <Text style={styles.countBadgeText}>{memberCount}</Text>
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
};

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
