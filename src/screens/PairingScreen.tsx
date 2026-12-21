import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AvatarConfig, Group, GroupType, InviteCode } from '../types/models';
import { getAnimalMeta } from '../constants/animals';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  cozySpacing,
  cozyTypography,
  getGroupAccent,
} from '../theme/cozyTheme';

export interface PairingScreenProps {
  initialTab?: 'partner' | 'friends';
  partnerGroup?: Group | null;
  partnerMemberName?: string | null;
  circleGroup?: Group | null;
  circleGroups?: Group[];
  circleMemberCount?: number;
  circleMemberCounts?: Record<string, number>;
  circleAvatars?: Record<string, AvatarConfig>;
  activeInviteCode?: InviteCode | null;
  isLoading?: boolean;
  errorMessage?: string | null;
  onGenerateInvite: (
    type: GroupType,
    circleName?: string,
    opts?: { groupId?: string; createNew?: boolean },
  ) => void | Promise<void>;
  onRedeemInvite: (code: string, type: GroupType) => void | Promise<void>;
  onShareInviteCode?: (code: string, type: GroupType) => void;
  onContinueToApp?: () => void;
}

export const PairingScreen: React.FC<PairingScreenProps> = ({
  initialTab = 'partner',
  partnerGroup = null,
  partnerMemberName = null,
  circleGroup = null,
  circleGroups = [],
  circleMemberCount = 0,
  circleMemberCounts = {},
  circleAvatars = {},
  activeInviteCode = null,
  isLoading = false,
  errorMessage = null,
  onGenerateInvite,
  onRedeemInvite,
  onShareInviteCode,
  onContinueToApp,
}) => {
  const [tab, setTab] = useState<'partner' | 'friends'>(initialTab);
  const allCircles =
    circleGroups.length > 0 ? circleGroups : circleGroup ? [circleGroup] : [];
  const [circleName, setCircleName] = useState(
    allCircles.length === 0 ? 'Cozy Squad' : '',
  );
  const [codeInput, setCodeInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!activeInviteCode?.expiresAt) return;
    const msLeft = Date.parse(activeInviteCode.expiresAt) - Date.now();
    if (!Number.isFinite(msLeft) || msLeft <= 0) {
      setNowMs(Date.now());
      return;
    }
    const t = setTimeout(() => setNowMs(Date.now()), Math.min(msLeft + 500, 2_147_483_000));
    return () => clearTimeout(t);
  }, [activeInviteCode]);

  const groupType: GroupType = tab === 'partner' ? 'partner' : 'circle';
  const accent = getGroupAccent(groupType);
  const isInviteFresh =
    activeInviteCode &&
    (!activeInviteCode.expiresAt ||
      !Number.isFinite(Date.parse(activeInviteCode.expiresAt)) ||
      Date.parse(activeInviteCode.expiresAt) > nowMs);
  const visibleInvite =
    isInviteFresh && activeInviteCode && activeInviteCode.type === groupType
      ? activeInviteCode
      : null;

  const inviteTargetCircle =
    visibleInvite && groupType === 'circle'
      ? allCircles.find((c) => c.id === visibleInvite.groupId) ?? null
      : null;

  const formattedCode = visibleInvite
    ? visibleInvite.code.split('').join(' ')
    : null;

  const busy = isLoading || generating || joining;

  const handleGenerate = async () => {
    if (busy) return;
    setLocalError(null);
    setSuccessBanner(null);
    setGenerating(true);
    try {
      if (groupType === 'circle') {
        await onGenerateInvite(
          'circle',
          circleName.trim() || `Friend Circle ${allCircles.length + 1}`,
          { createNew: true },
        );
        setCircleName('');
      } else {
        await onGenerateInvite('partner');
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleInviteExistingCircle = async (circle: Group) => {
    if (busy) return;
    setLocalError(null);
    setSuccessBanner(null);
    setGenerating(true);
    try {
      await onGenerateInvite('circle', circle.name ?? 'Friend Circle', {
        groupId: circle.id,
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleJoin = async () => {
    if (busy) return;
    const cleaned = codeInput.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (cleaned.length !== 6) {
      setLocalError('Please enter a 6-character invite code.');
      return;
    }
    setLocalError(null);
    setSuccessBanner(null);
    setJoining(true);
    try {
      await onRedeemInvite(cleaned, groupType);
      setCodeInput('');
      setSuccessBanner('Connected! You are now paired 🎉');
    } catch {
      // Error surfaced via errorMessage prop
    } finally {
      setJoining(false);
    }
  };

  const handleShare = async () => {
    if (!visibleInvite) return;
    if (onShareInviteCode) {
      onShareInviteCode(visibleInvite.code, groupType);
      return;
    }
    try {
      await Share.share({
        message:
          groupType === 'partner'
            ? `Join me on PawPing as my Partner! Use invite code: ${visibleInvite.code}`
            : `Join my PawPing Friend Circle! Use invite code: ${visibleInvite.code}`,
      });
    } catch {
      // Share cancelled or unavailable
    }
  };

  const combinedError = localError ?? errorMessage;

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.headerRow}>
            <Text style={[styles.title, styles.flex]}>
              Connect Your People 💌
            </Text>
            {onContinueToApp && (
              <Pressable
                onPress={onContinueToApp}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Close pairing screen"
                style={styles.closeBtn}
              >
                <Text style={styles.closeBtnText}>✕</Text>
              </Pressable>
            )}
          </View>
          <Text style={styles.subtitle}>
            Pair 1-to-1 with your partner and/or join a cozy Friend Circle of up
            to 12 friends.
          </Text>

          {/* Segmented Partner / Friend Circle Tabs */}
          <View style={styles.tabBar}>
            <Pressable
              onPress={() => {
                setTab('partner');
                setLocalError(null);
                setSuccessBanner(null);
              }}
              style={[
                styles.tabBtn,
                tab === 'partner' && {
                  backgroundColor: cozyColors.partnerSoft,
                  borderColor: cozyColors.partner,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[
                  styles.tabText,
                  tab === 'partner' && { color: cozyColors.partnerDeep },
                ]}
              >
                💕 Partner (1-to-1)
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                setTab('friends');
                setLocalError(null);
                setSuccessBanner(null);
              }}
              style={[
                styles.tabBtn,
                tab === 'friends' && {
                  backgroundColor: cozyColors.friendsSoft,
                  borderColor: cozyColors.friends,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[
                  styles.tabText,
                  tab === 'friends' && { color: cozyColors.friendsDeep },
                ]}
              >
                ✨ Friend Circle (12)
              </Text>
            </Pressable>
          </View>

          {/* Current connection status banner */}
          {tab === 'partner' && partnerGroup && (
            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: cozyColors.partnerSoft,
                  borderColor: cozyColors.partner,
                },
              ]}
            >
              <Text style={styles.statusTitle}>
                💖 Paired {partnerMemberName ? `with ${partnerMemberName}` : 'Partner Space Ready'}
              </Text>
              <Text style={styles.statusSub}>
                Your private 1-to-1 space is active. Generate a code below if
                your partner hasn&apos;t joined yet.
              </Text>
            </View>
          )}

          {tab === 'friends' && allCircles.length > 0 && (
            <View
              style={[
                styles.statusCard,
                {
                  backgroundColor: cozyColors.friendsSoft,
                  borderColor: cozyColors.friends,
                  gap: 10,
                },
              ]}
            >
              <Text style={styles.statusTitle}>
                🌈 Your Friend Circles ({allCircles.length})
              </Text>
              <Text style={styles.statusSub}>
                Each circle has its own unique floating animal widget. Tap
                Invite to share a code for any circle.
              </Text>
              <View style={styles.circleList}>
                {allCircles.map((c) => {
                  const count =
                    circleMemberCounts[c.id] ??
                    (c.id === circleGroup?.id ? circleMemberCount : 1);
                  const av = circleAvatars[c.id];
                  const emoji = av ? getAnimalMeta(av.animal).emoji : '🐾';
                  const isFull = count >= 12;
                  return (
                    <View key={c.id} style={styles.circleItemRow}>
                      <Text style={styles.circleItemEmoji}>{emoji}</Text>
                      <View style={styles.circleItemInfo}>
                        <Text style={styles.circleItemName} numberOfLines={1}>
                          {c.name || 'Friend Circle'}
                        </Text>
                        <Text style={styles.circleItemMeta}>
                          {count}/12 members
                        </Text>
                      </View>
                      <Pressable
                        disabled={busy || isFull}
                        onPress={() => void handleInviteExistingCircle(c)}
                        style={[
                          styles.circleInviteChip,
                          isFull && styles.circleInviteChipFull,
                        ]}
                      >
                        <Text
                          style={[
                            styles.circleInviteChipText,
                            isFull && { color: cozyColors.textMuted },
                          ]}
                        >
                          {isFull ? 'Full' : 'Invite'}
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            </View>
          )}

          {!!successBanner && !combinedError && (
            <View style={styles.successBanner}>
              <Text style={styles.successText}>{successBanner}</Text>
            </View>
          )}

          {!!combinedError && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>⚠️ {combinedError}</Text>
            </View>
          )}

          {/* Create / Generate Invite Code Card */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {tab === 'partner'
                ? '1. Invite Your Partner'
                : allCircles.length > 0
                  ? '1. Create Another Friend Circle'
                  : '1. Create a Friend Circle'}
            </Text>
            <Text style={styles.cardSub}>
              {tab === 'partner'
                ? 'Generate a private 6-character code (expires in 15 min).'
                : 'Up to 12 friends per circle — every circle gets its own distinct floating animal widget!'}
            </Text>

            {tab === 'friends' && (
              <TextInput
                value={circleName}
                onChangeText={setCircleName}
                placeholder={
                  allCircles.length > 0
                    ? 'New circle name (e.g. Gaming Squad, Work)'
                    : 'Circle name (e.g. Besties, Roommates)'
                }
                placeholderTextColor={cozyColors.textMuted}
                maxLength={32}
                style={styles.textInput}
              />
            )}

            {formattedCode && (
              <View
                style={[
                  styles.codeShowcase,
                  {
                    backgroundColor: accent.soft,
                    borderColor: accent.primary,
                  },
                ]}
              >
                <Text style={styles.codeLabel}>
                  {inviteTargetCircle
                    ? `Invite Code for ${inviteTargetCircle.name || 'Friend Circle'}`
                    : 'Your 6-Char Invite Code'}
                </Text>
                <Text
                  selectable
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.75}
                  style={styles.codeValue}
                >
                  {formattedCode}
                </Text>
                <Text style={styles.codeMeta}>
                  Valid for 15 minutes • Tap Share to send
                </Text>
                <View style={styles.codeBtnRow}>
                  <Pressable
                    onPress={handleShare}
                    style={[
                      styles.smallActionBtn,
                      { backgroundColor: accent.primary },
                    ]}
                  >
                    <Text style={styles.smallActionText}>📤 Share Code</Text>
                  </Pressable>
                  <Pressable
                    disabled={busy}
                    onPress={() => {
                      if (inviteTargetCircle) {
                        void handleInviteExistingCircle(inviteTargetCircle);
                      } else {
                        void handleGenerate();
                      }
                    }}
                    style={styles.smallGhostBtn}
                  >
                    <Text style={styles.smallGhostText}>↻ New Code</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {(tab === 'friends' || !formattedCode) && (
              <Pressable
                disabled={busy}
                onPress={() => void handleGenerate()}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: accent.primary },
                  busy && { opacity: 0.7 },
                ]}
              >
                <Text style={styles.primaryBtnText}>
                  {generating
                    ? 'Generating...'
                    : tab === 'partner'
                      ? '✨ Generate Partner Code'
                      : allCircles.length > 0
                        ? '✨ Create New Circle'
                        : '✨ Create Circle & Get Code'}
                </Text>
              </Pressable>
            )}
          </View>

          {/* Redeem / Join with Code Card */}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {tab === 'partner'
                ? '2. Have Your Partner’s Code?'
                : '2. Join an Existing Circle'}
            </Text>
            <Text style={styles.cardSub}>
              Enter the 6-character code someone shared with you.
            </Text>

            <TextInput
              value={codeInput}
              onChangeText={(txt) =>
                setCodeInput(txt.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6))
              }
              placeholder="A B 1 2 C D"
              placeholderTextColor={cozyColors.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={6}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (codeInput.length === 6) void handleJoin();
              }}
              style={styles.codeInput}
            />

            <Pressable
              disabled={busy || codeInput.length < 6}
              onPress={() => void handleJoin()}
              style={[
                styles.joinBtn,
                {
                  backgroundColor:
                    codeInput.length === 6
                      ? cozyColors.text
                      : cozyColors.surfaceMuted,
                },
              ]}
            >
              <Text
                style={[
                  styles.joinBtnText,
                  codeInput.length < 6 && { color: cozyColors.textMuted },
                ]}
              >
                {joining ? 'Joining...' : 'Join with Code 🐾'}
              </Text>
            </Pressable>
          </View>

          {onContinueToApp && (
            <Pressable onPress={onContinueToApp} style={styles.skipBtn}>
              <Text style={styles.skipBtnText}>
                {partnerGroup || allCircles.length > 0
                  ? 'Go to Dashboard →'
                  : 'Back to Dashboard →'}
              </Text>
            </Pressable>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: cozyColors.canvas,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    padding: cozySpacing.lg,
    gap: 16,
    paddingBottom: 36,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: cozyColors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: cozyColors.textSecondary,
  },
  title: {
    ...cozyTypography.title,
  },
  subtitle: {
    ...cozyTypography.body,
    color: cozyColors.textSecondary,
    marginTop: -6,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: cozyColors.surface,
    padding: 5,
    borderRadius: cozyRadii.pill,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 6,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: cozyRadii.pill,
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  tabText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: cozyColors.textSecondary,
  },
  statusCard: {
    borderRadius: cozyRadii.md,
    padding: 14,
    borderWidth: 1.5,
    gap: 4,
  },
  statusTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: cozyColors.text,
  },
  statusSub: {
    fontSize: 12.5,
    fontWeight: '500',
    color: cozyColors.textSecondary,
  },
  circleList: {
    gap: 8,
    marginTop: 4,
  },
  circleItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: cozyColors.border,
    gap: 10,
  },
  circleItemEmoji: {
    fontSize: 22,
  },
  circleItemInfo: {
    flex: 1,
    gap: 1,
  },
  circleItemName: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
  circleItemMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: cozyColors.textSecondary,
  },
  circleInviteChip: {
    backgroundColor: cozyColors.friends,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: cozyRadii.pill,
  },
  circleInviteChipFull: {
    backgroundColor: cozyColors.surfaceMuted,
  },
  circleInviteChipText: {
    fontSize: 12,
    fontWeight: '800',
    color: cozyColors.text,
  },
  successBanner: {
    backgroundColor: cozyColors.successSoft,
    borderRadius: cozyRadii.md,
    padding: 12,
    borderWidth: 1,
    borderColor: cozyColors.success,
  },
  successText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2B7D56',
  },
  errorBanner: {
    backgroundColor: cozyColors.dangerSoft,
    borderRadius: cozyRadii.md,
    padding: 12,
    borderWidth: 1,
    borderColor: cozyColors.danger,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.dangerDeep,
  },
  card: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.md,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 12,
    ...cozyShadows.card,
  },
  cardTitle: {
    ...cozyTypography.cardTitle,
  },
  cardSub: {
    fontSize: 13,
    fontWeight: '500',
    color: cozyColors.textSecondary,
    marginTop: -4,
  },
  textInput: {
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '700',
    color: cozyColors.text,
  },
  codeShowcase: {
    borderRadius: cozyRadii.md,
    padding: 16,
    borderWidth: 1.5,
    alignItems: 'center',
    gap: 6,
  },
  codeLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  codeValue: {
    fontSize: 30,
    fontWeight: '900',
    color: cozyColors.text,
    letterSpacing: 4,
  },
  codeMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: cozyColors.textSecondary,
  },
  codeBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  smallActionBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: cozyRadii.pill,
  },
  smallActionText: {
    fontSize: 13,
    fontWeight: '800',
    color: cozyColors.text,
  },
  smallGhostBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: cozyRadii.pill,
    backgroundColor: cozyColors.surface,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
  },
  smallGhostText: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  primaryBtn: {
    paddingVertical: 14,
    borderRadius: cozyRadii.md,
    alignItems: 'center',
    ...cozyShadows.soft,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: cozyColors.text,
  },
  codeInput: {
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 6,
    textAlign: 'center',
    color: cozyColors.text,
  },
  joinBtn: {
    paddingVertical: 14,
    borderRadius: cozyRadii.md,
    alignItems: 'center',
  },
  joinBtnText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  skipBtn: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  skipBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
});
