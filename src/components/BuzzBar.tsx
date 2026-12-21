import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { AnimalId, BuzzPattern, GroupType } from '../types/models';
import { getAnimalMeta } from '../constants/animals';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  cozySpacing,
  getGroupAccent,
} from '../theme/cozyTheme';

export interface BuzzCircleMemberOption {
  userId: string;
  displayName: string;
  animal: AnimalId;
}

export interface BuzzBarProps {
  groupType: GroupType;
  targetName: string;
  targetUserId?: string | null;
  circleMembers?: BuzzCircleMemberOption[];
  selectedRecipientId?: string | null; // null => Whole Circle
  onSelectRecipient?: (userId: string | null) => void;
  onSendBuzz: (
    pattern: BuzzPattern,
    target: 'circle' | string[],
  ) => void | Promise<void>;
  lastNormalBuzzAtMs?: number | null;
  cooldownMs?: number;
  disabled?: boolean;
}

interface PatternOption {
  pattern: BuzzPattern;
  label: string;
  emoji: string;
  hint: string;
  requiresHold: boolean;
}

const PATTERN_OPTIONS: PatternOption[] = [
  {
    pattern: 'short',
    label: 'Short',
    emoji: '⚡',
    hint: 'Quick friendly nudge',
    requiresHold: false,
  },
  {
    pattern: 'double',
    label: 'Double',
    emoji: '✨',
    hint: 'Hey! Look at your phone',
    requiresHold: false,
  },
  {
    pattern: 'heartbeat',
    label: 'Heartbeat',
    emoji: '💓',
    hint: 'Ba-dum... thinking of you',
    requiresHold: false,
  },
  {
    pattern: 'sos',
    label: 'SOS',
    emoji: '🆘',
    hint: 'Hold 1.2s — urgent alert, no cooldown',
    requiresHold: true,
  },
];

const SOS_HOLD_MS = 1200;

export const BuzzBar: React.FC<BuzzBarProps> = React.memo(({
  groupType,
  targetName,
  targetUserId,
  circleMembers = [],
  selectedRecipientId = null,
  onSelectRecipient,
  onSendBuzz,
  lastNormalBuzzAtMs = null,
  cooldownMs = 4000,
  disabled = false,
}) => {
  const accent = getGroupAccent(groupType);
  const [selectedPattern, setSelectedPattern] = useState<BuzzPattern>('heartbeat');
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    lastNormalBuzzAtMs
      ? Math.max(0, Math.ceil((cooldownMs - (Date.now() - lastNormalBuzzAtMs)) / 1000))
      : 0,
  );
  const [btnWidth, setBtnWidth] = useState(0);
  const [isHoldingSos, setIsHoldingSos] = useState(false);
  const [sosHint, setSosHint] = useState<string | null>(null);
  const [justSentLabel, setJustSentLabel] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const sosProgressAnim = useRef(new Animated.Value(0)).current;
  const sosTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sosAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const sosTriggeredRef = useRef(false);
  const sentFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentPatternMeta =
    PATTERN_OPTIONS.find((p) => p.pattern === selectedPattern) ??
    PATTERN_OPTIONS[0];

  const isCoolingDown = selectedPattern !== 'sos' && remainingSeconds > 0;

  // Tick cooldown timer once per second change while cooling down
  useEffect(() => {
    if (!lastNormalBuzzAtMs) {
      setRemainingSeconds(0);
      return;
    }
    const calcSec = () =>
      Math.max(
        0,
        Math.ceil((cooldownMs - (Date.now() - lastNormalBuzzAtMs)) / 1000),
      );
    const initial = calcSec();
    setRemainingSeconds(initial);
    if (initial <= 0) return;

    const interval = setInterval(() => {
      const next = calcSec();
      setRemainingSeconds((prev) => (prev === next ? prev : next));
      if (next <= 0) {
        clearInterval(interval);
      }
    }, 500);

    return () => clearInterval(interval);
  }, [lastNormalBuzzAtMs, cooldownMs]);

  useEffect(() => {
    return () => {
      if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
      if (sentFeedbackTimerRef.current) clearTimeout(sentFeedbackTimerRef.current);
      sosAnimRef.current?.stop();
    };
  }, []);

  const resolveTarget = (): 'circle' | string[] => {
    if (groupType === 'circle') {
      if (selectedRecipientId) {
        return [selectedRecipientId];
      }
      return 'circle';
    }
    return targetUserId ? [targetUserId] : [];
  };

  const getRecipientDisplayLabel = (): string => {
    if (groupType === 'circle') {
      if (selectedRecipientId) {
        const member = circleMembers.find((m) => m.userId === selectedRecipientId);
        return member ? member.displayName : targetName;
      }
      return circleMembers.length > 0
        ? `Whole Circle (${circleMembers.length})`
        : targetName;
    }
    return targetName;
  };

  const fireBuzz = async (pattern: BuzzPattern) => {
    const target = resolveTarget();
    setSendError(null);
    try {
      await onSendBuzz(pattern, target);
      try {
        void Haptics.notificationAsync(
          pattern === 'sos'
            ? Haptics.NotificationFeedbackType.Warning
            : Haptics.NotificationFeedbackType.Success,
        );
      } catch {
        // Haptics unavailable outside device
      }

      setJustSentLabel(
        pattern === 'sos'
          ? `SOS sent to ${getRecipientDisplayLabel()}!`
          : `${currentPatternMeta.emoji} Buzzed ${getRecipientDisplayLabel()}!`,
      );
      if (sentFeedbackTimerRef.current) clearTimeout(sentFeedbackTimerRef.current);
      sentFeedbackTimerRef.current = setTimeout(() => {
        setJustSentLabel(null);
      }, 2200);
    } catch (err) {
      setJustSentLabel(null);
      setSendError(
        err instanceof Error ? err.message : 'Could not send buzz right now.',
      );
      if (sentFeedbackTimerRef.current) clearTimeout(sentFeedbackTimerRef.current);
      sentFeedbackTimerRef.current = setTimeout(() => {
        setSendError(null);
      }, 2800);
    }
  };

  const handleNormalBuzzPress = () => {
    if (disabled || isCoolingDown) return;
    if (selectedPattern === 'sos') {
      setSosHint('Press & hold for 1.2s so SOS is never sent by accident');
      return;
    }
    void fireBuzz(selectedPattern);
  };

  const handleSosPressIn = () => {
    if (disabled || selectedPattern !== 'sos') return;
    sosTriggeredRef.current = false;
    setIsHoldingSos(true);
    setSosHint(null);
    sosProgressAnim.setValue(0);

    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {
      // ignore
    }

    sosAnimRef.current = Animated.timing(sosProgressAnim, {
      toValue: 1,
      duration: SOS_HOLD_MS,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    sosAnimRef.current.start();

    sosTimerRef.current = setTimeout(() => {
      sosTriggeredRef.current = true;
      setIsHoldingSos(false);
      fireBuzz('sos').catch(() => undefined);
      Animated.timing(sosProgressAnim, {
        toValue: 0,
        duration: 240,
        useNativeDriver: true,
      }).start();
    }, SOS_HOLD_MS);
  };

  const handleSosPressOut = () => {
    if (selectedPattern !== 'sos') return;
    if (sosTimerRef.current) {
      clearTimeout(sosTimerRef.current);
      sosTimerRef.current = null;
    }
    sosAnimRef.current?.stop();
    setIsHoldingSos(false);

    if (!sosTriggeredRef.current) {
      setSosHint('Keep holding until the bar fills to send SOS');
    }

    Animated.timing(sosProgressAnim, {
      toValue: 0,
      duration: 180,
      useNativeDriver: true,
    }).start();
  };

  const isSos = selectedPattern === 'sos';
  const progressTranslateX = sosProgressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-(btnWidth || 320), 0],
  });

  const recipientLabel = getRecipientDisplayLabel();

  return (
    <View style={styles.card}>
      {isSos && (
        <Text style={[styles.hint, { color: cozyColors.dangerDeep }]}>
          🆘 Hold 1.2s for urgent SOS alert
        </Text>
      )}

      {/* Circle target switcher (Whole Circle vs individual friend) */}
      {groupType === 'circle' && circleMembers.length > 0 && onSelectRecipient && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.recipientRow}
        >
          <Pressable
            onPress={() => onSelectRecipient(null)}
            style={[
              styles.recipientChip,
              selectedRecipientId === null && {
                backgroundColor: cozyColors.friendsSoft,
                borderColor: cozyColors.friends,
              },
            ]}
          >
            <Text style={styles.recipientChipText}>
              🌈 Whole Circle ({circleMembers.length})
            </Text>
          </Pressable>

          {circleMembers.map((member) => {
            const active = selectedRecipientId === member.userId;
            const animalMeta = getAnimalMeta(member.animal);
            return (
              <Pressable
                key={member.userId}
                onPress={() => onSelectRecipient(member.userId)}
                style={[
                  styles.recipientChip,
                  active && {
                    backgroundColor: cozyColors.friendsSkySoft,
                    borderColor: cozyColors.friendsSky,
                  },
                ]}
              >
                <Text style={styles.recipientChipText}>
                  {animalMeta.emoji} {member.displayName}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Pattern selector pills */}
      <View style={styles.patternRow}>
        {PATTERN_OPTIONS.map((item) => {
          const active = selectedPattern === item.pattern;
          const isSosPill = item.pattern === 'sos';

          return (
            <Pressable
              key={item.pattern}
              onPress={() => {
                setSelectedPattern(item.pattern);
                setSosHint(null);
              }}
              style={[
                styles.patternPill,
                active &&
                  (isSosPill
                    ? styles.patternPillSosActive
                    : {
                        backgroundColor: accent.soft,
                        borderColor: accent.primary,
                      }),
              ]}
            >
              <Text style={styles.patternEmoji}>{item.emoji}</Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[
                  styles.patternLabel,
                  active && {
                    color: isSosPill ? cozyColors.dangerDeep : cozyColors.text,
                  },
                ]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Prominent Buzz / Hold-for-SOS button */}
      <Pressable
        disabled={disabled || (!isSos && isCoolingDown)}
        onLayout={(e) => setBtnWidth(e.nativeEvent.layout.width)}
        onPress={isSos ? undefined : handleNormalBuzzPress}
        onPressIn={isSos ? handleSosPressIn : undefined}
        onPressOut={isSos ? handleSosPressOut : undefined}
        style={({ pressed }) => [
          styles.buzzButton,
          {
            backgroundColor: isSos
              ? cozyColors.dangerSoft
              : disabled || isCoolingDown
                ? cozyColors.surfaceMuted
                : accent.primary,
            borderColor: isSos ? cozyColors.danger : 'transparent',
            borderWidth: isSos ? 2 : 0,
            transform: [{ scale: pressed && !isSos ? 0.97 : 1 }],
          },
        ]}
        accessibilityRole="button"
        accessibilityLabel={
          isSos
            ? `Hold to send SOS alert to ${recipientLabel}`
            : `Buzz ${recipientLabel} with ${currentPatternMeta.label} pattern`
        }
      >
        {/* SOS hold safety fill bar (native-driver translateX) */}
        {isSos && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sosFillBar,
              {
                transform: [{ translateX: progressTranslateX }],
              },
            ]}
          />
        )}

        <View style={styles.buzzButtonContent}>
          <Text style={styles.buzzButtonEmoji}>{currentPatternMeta.emoji}</Text>
          <View style={styles.buzzButtonTextCol}>
            <Text
              style={[
                styles.buzzButtonTitle,
                {
                  color: isSos
                    ? isHoldingSos
                      ? '#FFFFFF'
                      : cozyColors.dangerDeep
                    : disabled || isCoolingDown
                      ? cozyColors.textMuted
                      : cozyColors.text,
                },
              ]}
            >
              {isSos
                ? isHoldingSos
                  ? 'Keep holding for SOS...'
                  : `Hold 1.2s to SOS ${recipientLabel}`
                : isCoolingDown
                  ? `Cooling down (${remainingSeconds}s)`
                  : `Buzz ${recipientLabel}`}
            </Text>
            <Text
              style={[
                styles.buzzButtonSub,
                {
                  color: isSos
                    ? isHoldingSos
                      ? '#FFF5F5'
                      : cozyColors.dangerDeep
                    : disabled || isCoolingDown
                      ? cozyColors.textMuted
                      : cozyColors.text,
                },
              ]}
            >
              {isSos
                ? 'Safety hold prevents accidental alerts'
                : isCoolingDown
                  ? 'SOS is still available anytime'
                  : `${currentPatternMeta.label} vibration + speech bubble`}
            </Text>
          </View>
        </View>
      </Pressable>

      {!!sosHint && <Text style={styles.sosHintText}>{sosHint}</Text>}
      {!!sendError && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>⚠️ {sendError}</Text>
        </View>
      )}
      {!!justSentLabel && (
        <View style={styles.sentBanner}>
          <Text style={styles.sentBannerText}>{justSentLabel}</Text>
        </View>
      )}
    </View>
  );
});

BuzzBar.displayName = 'BuzzBar';

const styles = StyleSheet.create({
  card: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.md,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 12,
    ...cozyShadows.card,
  },
  hint: {
    fontSize: 12,
    fontWeight: '600',
    color: cozyColors.textSecondary,
  },
  recipientRow: {
    gap: 8,
    paddingVertical: 2,
  },
  recipientChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: cozyRadii.pill,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
  },
  recipientChipText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: cozyColors.text,
  },
  patternRow: {
    flexDirection: 'row',
    gap: 8,
  },
  patternPill: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: cozyRadii.sm,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  patternPillSosActive: {
    backgroundColor: cozyColors.dangerSoft,
    borderColor: cozyColors.danger,
  },
  patternEmoji: {
    fontSize: 15,
  },
  patternLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  buzzButton: {
    borderRadius: cozyRadii.md,
    minHeight: 60,
    overflow: 'hidden',
    justifyContent: 'center',
    ...cozyShadows.soft,
  },
  sosFillBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: cozyColors.danger,
  },
  buzzButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
  },
  buzzButtonEmoji: {
    fontSize: 22,
  },
  buzzButtonTextCol: {
    alignItems: 'flex-start',
    flexShrink: 1,
  },
  buzzButtonTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  buzzButtonSub: {
    fontSize: 11.5,
    fontWeight: '600',
    opacity: 0.85,
  },
  sosHintText: {
    fontSize: 12,
    fontWeight: '700',
    color: cozyColors.dangerDeep,
    textAlign: 'center',
  },
  sentBanner: {
    backgroundColor: cozyColors.successSoft,
    borderRadius: cozyRadii.sm,
    paddingVertical: 6,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  sentBannerText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#2B7D56',
  },
  errorBanner: {
    backgroundColor: cozyColors.dangerSoft,
    borderRadius: cozyRadii.sm,
    paddingVertical: 6,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  errorBannerText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: cozyColors.dangerDeep,
  },
});
