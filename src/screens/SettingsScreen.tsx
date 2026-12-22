import React, { useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AnimalId,
  AvatarConfig,
  DistanceUnit,
  UserProfile,
} from '../types/models';
import {
  ANIMAL_LIST,
  getAnimalMeta,
  PASTEL_AVATAR_COLORS,
} from '../constants/animals';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  cozySpacing,
  cozyTypography,
} from '../theme/cozyTheme';
import { AnimalAvatar } from '../components/AnimalAvatar';

export interface CircleMemberSettingsItem {
  userId: string;
  displayName: string;
  avatar: AvatarConfig;
  floatingEnabled: boolean;
}

export interface CircleSettingsItem {
  id: string;
  name: string;
  avatar: AvatarConfig;
  floatingEnabled: boolean;
  memberCount: number;
  members?: CircleMemberSettingsItem[];
}

export interface SettingsScreenProps {
  profile: UserProfile;
  hasPartner: boolean;
  hasCircle: boolean;
  partnerName?: string | null;
  circleName?: string | null;
  circles?: CircleSettingsItem[];
  overlayPermissionGranted?: boolean;
  batteryOptimizationIgnored?: boolean;
  pushTokenRegistered?: boolean;
  usageStatsGranted?: boolean;
  vibrateInSilentMode?: boolean;
  onToggleFloatingPartner: (enabled: boolean) => void;
  onToggleFloatingFriends: (enabled: boolean) => void;
  onToggleCircleFloating?: (groupId: string, enabled: boolean) => void;
  onToggleCircleMemberFloating?: (
    groupId: string,
    userId: string,
    enabled: boolean,
  ) => void;
  onToggleVibrateInSilentMode?: (enabled: boolean) => void;
  onTestBuzzVibration?: () => void;
  onToggleShareWithPartner: (shareEnabled: boolean) => void;
  onToggleShareWithFriends: (shareEnabled: boolean) => void;
  onChangePartnerAvatar: (avatar: AvatarConfig) => void | Promise<void>;
  onChangeFriendAvatar: (avatar: AvatarConfig) => void | Promise<void>;
  onChangeCircleAvatar?: (
    groupId: string,
    avatar: AvatarConfig,
  ) => void | Promise<void>;
  onChangeDistanceUnit: (unit: DistanceUnit) => void;
  onRequestOverlayPermission?: () => void;
  onRequestBatteryOptimization?: () => void;
  onOpenAutoStartSettings?: () => void;
  onRequestUsageStatsPermission?: () => void;
  onOpenPairing?: (tab: 'partner' | 'friends') => void;
  onUnpairPartner: () => void | Promise<void>;
  onLeaveCircle: () => void | Promise<void>;
  onLeaveCircleById?: (groupId: string) => void | Promise<void>;
}

type EditingAvatarTarget =
  | { kind: 'partner' }
  | { kind: 'friends' }
  | { kind: 'circle'; groupId: string; name: string };

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  profile,
  hasPartner,
  hasCircle,
  partnerName = null,
  circleName = null,
  circles = [],
  overlayPermissionGranted = true,
  batteryOptimizationIgnored = false,
  pushTokenRegistered = false,
  usageStatsGranted = false,
  vibrateInSilentMode = true,
  onToggleFloatingPartner,
  onToggleFloatingFriends,
  onToggleCircleFloating,
  onToggleCircleMemberFloating,
  onToggleVibrateInSilentMode,
  onTestBuzzVibration,
  onToggleShareWithPartner,
  onToggleShareWithFriends,
  onChangePartnerAvatar,
  onChangeFriendAvatar,
  onChangeCircleAvatar,
  onChangeDistanceUnit,
  onRequestOverlayPermission,
  onRequestBatteryOptimization,
  onOpenAutoStartSettings,
  onRequestUsageStatsPermission,
  onOpenPairing,
  onUnpairPartner,
  onLeaveCircle,
  onLeaveCircleById,
}) => {
  const [editingTarget, setEditingTarget] =
    useState<EditingAvatarTarget | null>(null);
  const [draftAvatar, setDraftAvatar] = useState<AvatarConfig>(
    profile.partnerAvatar,
  );
  const [duplicateNote, setDuplicateNote] = useState<string | null>(null);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const openPartnerPicker = () => {
    setEditingTarget({ kind: 'partner' });
    setDuplicateNote(null);
    setDraftAvatar(profile.partnerAvatar);
  };

  const openDefaultFriendsPicker = () => {
    setEditingTarget({ kind: 'friends' });
    setDuplicateNote(null);
    setDraftAvatar(profile.friendAvatar);
  };

  const openCirclePicker = (circle: CircleSettingsItem) => {
    setEditingTarget({ kind: 'circle', groupId: circle.id, name: circle.name });
    setDuplicateNote(null);
    setDraftAvatar(circle.avatar);
  };

  // Map each animal already assigned to OTHER widgets so every floating pet stays distinct
  const getUsedAnimalsByOthers = (
    target: EditingAvatarTarget | null,
  ): Map<AnimalId, string> => {
    const used = new Map<AnimalId, string>();
    if (!target) return used;
    if (target.kind !== 'partner') {
      used.set(profile.partnerAvatar.animal, 'Partner');
    }
    if (circles.length > 0) {
      circles.forEach((c) => {
        if (target.kind === 'circle' && target.groupId === c.id) return;
        if (!used.has(c.avatar.animal)) {
          used.set(c.avatar.animal, `"${c.name}"`);
        }
      });
    } else if (target.kind !== 'friends') {
      used.set(profile.friendAvatar.animal, 'Friend Circle');
    }
    return used;
  };

  const usedByOthersMap = getUsedAnimalsByOthers(editingTarget);

  const handlePickAnimal = (animalId: AnimalId) => {
    const owner = usedByOthersMap.get(animalId);
    if (owner && usedByOthersMap.size < ANIMAL_LIST.length) {
      setDuplicateNote(
        `Heads up: ${getAnimalMeta(animalId).name} is already used for ${owner}. Pick a different animal so every floating widget stays unique!`,
      );
      return;
    }

    setDuplicateNote(null);
    setDraftAvatar({
      animal: animalId,
      color: getAnimalMeta(animalId).defaultColor,
    });
  };

  const handleSaveAvatar = async () => {
    if (!editingTarget || savingAvatar) return;
    setSavingAvatar(true);
    setDuplicateNote(null);
    try {
      if (editingTarget.kind === 'partner') {
        await onChangePartnerAvatar(draftAvatar);
      } else if (editingTarget.kind === 'circle' && onChangeCircleAvatar) {
        await onChangeCircleAvatar(editingTarget.groupId, draftAvatar);
      } else {
        await onChangeFriendAvatar(draftAvatar);
      }
      setEditingTarget(null);
    } catch (err) {
      setDuplicateNote(
        err instanceof Error
          ? err.message
          : 'Could not save avatar right now. Please try again.',
      );
    } finally {
      setSavingAvatar(false);
    }
  };

  const confirmUnpairPartner = () => {
    if (actionBusy) return;
    Alert.alert(
      'Unpair Partner?',
      `This disconnects you from ${partnerName || 'your partner'} and hides the Partner floating bubble.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unpair',
          style: 'destructive',
          onPress: () => {
            setActionBusy(true);
            void Promise.resolve(onUnpairPartner())
              .catch((err) => {
                Alert.alert(
                  'Unpair Failed',
                  err instanceof Error ? err.message : 'Please try again.',
                );
              })
              .finally(() => setActionBusy(false));
          },
        },
      ],
    );
  };

  const confirmLeaveCircle = (targetCircle?: CircleSettingsItem) => {
    if (actionBusy) return;
    const label = targetCircle?.name || circleName || 'your Friend Circle';
    Alert.alert(
      `Leave ${label}?`,
      `You will leave ${label} and hide its floating animal widget.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave Circle',
          style: 'destructive',
          onPress: () => {
            setActionBusy(true);
            const task =
              targetCircle && onLeaveCircleById
                ? onLeaveCircleById(targetCircle.id)
                : onLeaveCircle();
            void Promise.resolve(task)
              .catch((err) => {
                Alert.alert(
                  'Could Not Leave Circle',
                  err instanceof Error ? err.message : 'Please try again.',
                );
              })
              .finally(() => setActionBusy(false));
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.title}>Settings ⚙️</Text>
        <Text style={styles.subtitle}>
          Customize your floating avatars, sharing privacy, and spaces.
        </Text>

        {/* Floating Home Screen Avatars Section */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>🫧 Floating Android Avatars</Text>
          <Text style={styles.sectionSub}>
            Each bubble floats independently on your screen — tap to wiggle,
            hold 500ms to jump straight to that tab.
          </Text>

          {!overlayPermissionGranted && onRequestOverlayPermission && (
            <Pressable
              onPress={onRequestOverlayPermission}
              style={styles.overlayBanner}
            >
              <Text style={styles.overlayBannerText}>
                ⚠️ Enable &ldquo;Display over other apps&rdquo; to show floating
                bubbles →
              </Text>
            </Pressable>
          )}

          <View style={styles.toggleRow}>
            <AnimalAvatar
              animal={profile.partnerAvatar.animal}
              color={profile.partnerAvatar.color}
              groupType="partner"
              size={44}
              interactive={false}
            />
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleTitle}>Floating Partner Avatar</Text>
              <Text style={styles.toggleSub}>
                Seated mascot • Tap to buzz, hold for Partner tab
              </Text>
            </View>
            <Switch
              value={profile.floatingPartnerEnabled}
              onValueChange={onToggleFloatingPartner}
              trackColor={{
                false: cozyColors.borderStrong,
                true: cozyColors.partner,
              }}
              thumbColor="#FFFFFF"
            />
          </View>

          {circles.length > 0 && onToggleCircleFloating ? (
            circles.map((circle) => (
              <React.Fragment key={`float-${circle.id}`}>
                <View style={styles.divider} />
                <View style={styles.toggleRow}>
                  <AnimalAvatar
                    animal={circle.avatar.animal}
                    color={circle.avatar.color}
                    groupType="circle"
                    size={44}
                    interactive={false}
                  />
                  <View style={styles.toggleTextCol}>
                    <Text style={styles.toggleTitle} numberOfLines={1}>
                      {circle.name} Widget
                    </Text>
                    <Text style={styles.toggleSub}>
                      {circle.memberCount <= 1
                        ? `${getAnimalMeta(circle.avatar.animal).name} • Mascots appear as friends join`
                        : `${circle.memberCount - 1} member mascot${circle.memberCount - 1 === 1 ? '' : 's'} • Tap to buzz each friend`}
                    </Text>
                  </View>
                  <Switch
                    value={circle.floatingEnabled}
                    onValueChange={(enabled) =>
                      onToggleCircleFloating(circle.id, enabled)
                    }
                    trackColor={{
                      false: cozyColors.borderStrong,
                      true: cozyColors.friends,
                    }}
                    thumbColor="#FFFFFF"
                  />
                </View>
                {circle.floatingEnabled &&
                  onToggleCircleMemberFloating &&
                  (circle.members ?? []).map((member) => (
                    <View
                      key={`float-member-${circle.id}-${member.userId}`}
                      style={styles.memberToggleRow}
                    >
                      <AnimalAvatar
                        animal={member.avatar.animal}
                        color={member.avatar.color}
                        groupType="circle"
                        size={34}
                        interactive={false}
                      />
                      <View style={styles.toggleTextCol}>
                        <Text style={styles.memberToggleName} numberOfLines={1}>
                          {member.displayName}
                        </Text>
                        <Text style={styles.toggleSub}>
                          {getAnimalMeta(member.avatar.animal).name} • Live mood &amp; activity
                        </Text>
                      </View>
                      <Switch
                        value={member.floatingEnabled}
                        onValueChange={(enabled) =>
                          onToggleCircleMemberFloating(
                            circle.id,
                            member.userId,
                            enabled,
                          )
                        }
                        trackColor={{
                          false: cozyColors.borderStrong,
                          true: cozyColors.friends,
                        }}
                        thumbColor="#FFFFFF"
                      />
                    </View>
                  ))}
              </React.Fragment>
            ))
          ) : (
            <>
              <View style={styles.divider} />

              <View style={styles.toggleRow}>
                <AnimalAvatar
                  animal={profile.friendAvatar.animal}
                  color={profile.friendAvatar.color}
                  groupType="circle"
                  size={44}
                  interactive={false}
                />
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>
                    Floating Friend Circle Avatar
                  </Text>
                  <Text style={styles.toggleSub}>
                    Seated mascot • Tap to buzz, hold for Friends tab
                  </Text>
                </View>
                <Switch
                  value={profile.floatingFriendsEnabled}
                  onValueChange={onToggleFloatingFriends}
                  trackColor={{
                    false: cozyColors.borderStrong,
                    true: cozyColors.friends,
                  }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </>
          )}

          <View style={styles.divider} />

          <Pressable
            onPress={onRequestBatteryOptimization}
            disabled={!onRequestBatteryOptimization || batteryOptimizationIgnored}
            accessibilityRole="button"
            accessibilityLabel="Allow unrestricted battery for floating pets"
            style={styles.toggleRow}
          >
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleTitle}>
                Keep Pet Alive When App Closed
              </Text>
              <Text style={styles.toggleSub}>
                {batteryOptimizationIgnored
                  ? 'Unrestricted battery active — survives clearing Recent Apps'
                  : 'Required so clearing Recent Apps won’t close your mascot'}
              </Text>
            </View>
            <View
              style={[
                styles.statusPill,
                batteryOptimizationIgnored
                  ? styles.statusPillActive
                  : styles.statusPillAction,
              ]}
            >
              <Text
                style={[
                  styles.statusPillText,
                  batteryOptimizationIgnored
                    ? styles.statusPillTextActive
                    : styles.statusPillTextAction,
                ]}
              >
                {batteryOptimizationIgnored ? 'Active' : 'Tap to allow'}
              </Text>
            </View>
          </Pressable>

          {onOpenAutoStartSettings && (
            <>
              <View style={styles.divider} />
              <Pressable
                onPress={onOpenAutoStartSettings}
                accessibilityRole="button"
                accessibilityLabel="Open phone AutoStart and background settings"
                style={styles.toggleRow}
              >
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>
                    Phone AutoStart &amp; Background Run
                  </Text>
                  <Text style={styles.toggleSub}>
                    On Xiaomi, OPPO, Realme, Vivo, Tecno or Samsung: allow
                    AutoStart &amp; lock PawPing in Recent Apps
                  </Text>
                </View>
                <View style={[styles.statusPill, styles.statusPillAction]}>
                  <Text style={[styles.statusPillText, styles.statusPillTextAction]}>
                    Open →
                  </Text>
                </View>
              </Pressable>
            </>
          )}

          <View style={styles.divider} />

          <View style={styles.toggleRow}>
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleTitle}>
                Background Buzz &amp; Notifications
              </Text>
              <Text style={styles.toggleSub}>
                {pushTokenRegistered
                  ? 'Instant FCM push + native background poller active'
                  : 'Native background poller + screen-off wake active'}
              </Text>
            </View>
            <View
              style={[
                styles.statusPill,
                styles.statusPillActive,
              ]}
            >
              <Text
                style={[
                  styles.statusPillText,
                  styles.statusPillTextActive,
                ]}
              >
                {pushTokenRegistered ? 'FCM + Native' : 'Native Active'}
              </Text>
            </View>
          </View>

          {onToggleVibrateInSilentMode && (
            <>
              <View style={styles.divider} />
              <View style={styles.toggleRow}>
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>
                    Vibrate Even in Silent Mode
                  </Text>
                  <Text style={styles.toggleSub}>
                    Ensures Partner &amp; Circle buzzes still vibrate on Android 13+
                  </Text>
                </View>
                <Switch
                  value={vibrateInSilentMode}
                  onValueChange={onToggleVibrateInSilentMode}
                  trackColor={{
                    false: cozyColors.borderStrong,
                    true: cozyColors.partner,
                  }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </>
          )}

          {onTestBuzzVibration && (
            <>
              <View style={styles.divider} />
              <Pressable
                onPress={onTestBuzzVibration}
                accessibilityRole="button"
                accessibilityLabel="Test buzz vibration"
                style={styles.toggleRow}
              >
                <View style={styles.toggleTextCol}>
                  <Text style={styles.toggleTitle}>Test Buzz Vibration 📳</Text>
                  <Text style={styles.toggleSub}>
                    Tap to feel a sample heartbeat vibration right now
                  </Text>
                </View>
                <View style={[styles.statusPill, styles.statusPillAction]}>
                  <Text style={[styles.statusPillText, styles.statusPillTextAction]}>
                    Test
                  </Text>
                </View>
              </Pressable>
            </>
          )}
          <View style={styles.divider} />

          <Pressable
            onPress={onRequestUsageStatsPermission}
            disabled={!onRequestUsageStatsPermission || usageStatsGranted}
            accessibilityRole="button"
            accessibilityLabel="Allow Usage Access to detect gaming activity"
            style={styles.toggleRow}
          >
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleTitle}>
                🎮 Detect Gaming Activity on Map
              </Text>
              <Text style={styles.toggleSub}>
                {usageStatsGranted
                  ? 'Shows 🎮 Playing a game when you play games'
                  : 'Optional Usage Access to show when you are gaming'}
              </Text>
            </View>
            <View
              style={[
                styles.statusPill,
                usageStatsGranted
                  ? styles.statusPillActive
                  : styles.statusPillAction,
              ]}
            >
              <Text
                style={[
                  styles.statusPillText,
                  usageStatsGranted
                    ? styles.statusPillTextActive
                    : styles.statusPillTextAction,
                ]}
              >
                {usageStatsGranted ? 'Active' : 'Tap to allow'}
              </Text>
            </View>
          </Pressable>
        </View>

        {/* Independent Pause Sharing Toggles */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>🛡️ Pause Location Sharing</Text>
          <Text style={styles.sectionSub}>
            Pause live GPS independently for Partner or Friend Circle anytime.
          </Text>

          <View style={styles.toggleRow}>
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleTitle}>
                Pause Sharing with Partner
              </Text>
              <Text style={styles.toggleSub}>
                {profile.shareWithPartner
                  ? 'Currently sharing live location 💕'
                  : 'Paused — Partner sees your last sleepy spot'}
              </Text>
            </View>
            <Switch
              value={!profile.shareWithPartner}
              onValueChange={(paused) => onToggleShareWithPartner(!paused)}
              trackColor={{
                false: cozyColors.borderStrong,
                true: cozyColors.warning,
              }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.toggleRow}>
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleTitle}>
                {circles.length > 1
                  ? 'Pause Sharing with All Circles'
                  : 'Pause Sharing with Friends'}
              </Text>
              <Text style={styles.toggleSub}>
                {profile.shareWithFriends
                  ? circles.length > 1
                    ? 'Currently sharing with all your circles ✨'
                    : 'Currently sharing with your circle ✨'
                  : 'Paused — Friends cannot see live updates'}
              </Text>
            </View>
            <Switch
              value={!profile.shareWithFriends}
              onValueChange={(paused) => onToggleShareWithFriends(!paused)}
              trackColor={{
                false: cozyColors.borderStrong,
                true: cozyColors.warning,
              }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* Change Animal Avatars */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>🐾 Your Animal Avatars</Text>
          <Text style={styles.sectionSub}>
            Each space has its own distinct floating animal widget.
          </Text>
          <View style={styles.avatarCardsGrid}>
            <Pressable
              onPress={openPartnerPicker}
              style={[
                styles.avatarChangeBox,
                {
                  backgroundColor: cozyColors.partnerSoft,
                  borderColor: cozyColors.partner,
                },
              ]}
            >
              <AnimalAvatar
                animal={profile.partnerAvatar.animal}
                color={profile.partnerAvatar.color}
                groupType="partner"
                size={56}
                interactive={false}
              />
              <Text style={styles.avatarChangeLabel} numberOfLines={1}>
                💕 Partner
              </Text>
              <Text style={styles.avatarChangeName} numberOfLines={1}>
                {getAnimalMeta(profile.partnerAvatar.animal).name}
              </Text>
              <Text style={styles.avatarChangeTap}>Tap to change</Text>
            </Pressable>

            {circles.length > 0 ? (
              circles.map((circle) => (
                <Pressable
                  key={`av-${circle.id}`}
                  onPress={() => openCirclePicker(circle)}
                  style={[
                    styles.avatarChangeBox,
                    {
                      backgroundColor: cozyColors.friendsSoft,
                      borderColor: cozyColors.friends,
                    },
                  ]}
                >
                  <AnimalAvatar
                    animal={circle.avatar.animal}
                    color={circle.avatar.color}
                    groupType="circle"
                    size={56}
                    interactive={false}
                  />
                  <Text style={styles.avatarChangeLabel} numberOfLines={1}>
                    ✨ {circle.name}
                  </Text>
                  <Text style={styles.avatarChangeName} numberOfLines={1}>
                    {getAnimalMeta(circle.avatar.animal).name}
                  </Text>
                  <Text style={styles.avatarChangeTap}>Tap to change</Text>
                </Pressable>
              ))
            ) : (
              <Pressable
                onPress={openDefaultFriendsPicker}
                style={[
                  styles.avatarChangeBox,
                  {
                    backgroundColor: cozyColors.friendsSoft,
                    borderColor: cozyColors.friends,
                  },
                ]}
              >
                <AnimalAvatar
                  animal={profile.friendAvatar.animal}
                  color={profile.friendAvatar.color}
                  groupType="circle"
                  size={56}
                  interactive={false}
                />
                <Text style={styles.avatarChangeLabel} numberOfLines={1}>
                  ✨ Friends Avatar
                </Text>
                <Text style={styles.avatarChangeName} numberOfLines={1}>
                  {getAnimalMeta(profile.friendAvatar.animal).name}
                </Text>
                <Text style={styles.avatarChangeTap}>Tap to change</Text>
              </Pressable>
            )}
          </View>
        </View>

        {/* Distance Unit Toggle */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>📏 Distance & Speed Units</Text>
          <View style={styles.unitSegment}>
            {(
              [
                { unit: 'km', label: 'Kilometers (km)' },
                { unit: 'mi', label: 'Miles (mi)' },
              ] as const
            ).map((opt) => {
              const active = profile.distanceUnit === opt.unit;
              return (
                <Pressable
                  key={opt.unit}
                  onPress={() => onChangeDistanceUnit(opt.unit)}
                  style={[
                    styles.unitBtn,
                    active && styles.unitBtnActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.unitBtnText,
                      active && styles.unitBtnTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* Spaces & Unpair / Leave */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>💌 Partner & Friend Circle</Text>

          {onOpenPairing && (
            <View style={styles.pairingShortcuts}>
              <Pressable
                onPress={() => onOpenPairing('partner')}
                style={[
                  styles.pairingBtn,
                  { backgroundColor: cozyColors.partnerSoft },
                ]}
              >
                <Text style={styles.pairingBtnText}>
                  {hasPartner ? 'Manage Partner Invite' : 'Pair Partner 💕'}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => onOpenPairing('friends')}
                style={[
                  styles.pairingBtn,
                  { backgroundColor: cozyColors.friendsSoft },
                ]}
              >
                <Text style={styles.pairingBtnText}>
                  {hasCircle ? 'Manage Circles ✨' : 'Join / Create Circle ✨'}
                </Text>
              </Pressable>
            </View>
          )}

          {circles.length > 0 && onLeaveCircleById ? (
            <View style={styles.circlesLeaveList}>
              {circles.map((circle) => (
                <View key={`leave-${circle.id}`} style={styles.circleLeaveRow}>
                  <Text style={styles.circleLeaveEmoji}>
                    {getAnimalMeta(circle.avatar.animal).emoji}
                  </Text>
                  <View style={styles.toggleTextCol}>
                    <Text style={styles.circleLeaveName} numberOfLines={1}>
                      {circle.name}
                    </Text>
                    <Text style={styles.circleLeaveMeta}>
                      {circle.memberCount}/12 members
                    </Text>
                  </View>
                  <Pressable
                    disabled={actionBusy}
                    onPress={() => confirmLeaveCircle(circle)}
                    hitSlop={6}
                    style={[
                      styles.circleLeaveBtn,
                      actionBusy && styles.dangerBtnDisabled,
                    ]}
                  >
                    <Text style={styles.circleLeaveBtnText}>Leave</Text>
                  </Pressable>
                </View>
              ))}
              {hasPartner && (
                <Pressable
                  disabled={actionBusy}
                  onPress={confirmUnpairPartner}
                  style={[
                    styles.dangerBtnFull,
                    actionBusy && styles.dangerBtnDisabled,
                  ]}
                >
                  <Text style={styles.dangerBtnText}>Unpair Partner</Text>
                </Pressable>
              )}
            </View>
          ) : (
            <View style={styles.dangerRow}>
              <Pressable
                disabled={!hasPartner}
                onPress={confirmUnpairPartner}
                style={[
                  styles.dangerBtn,
                  !hasPartner && styles.dangerBtnDisabled,
                ]}
              >
                <Text style={styles.dangerBtnText}>Unpair Partner</Text>
              </Pressable>

              <Pressable
                disabled={!hasCircle}
                onPress={() => confirmLeaveCircle()}
                style={[
                  styles.dangerBtn,
                  !hasCircle && styles.dangerBtnDisabled,
                ]}
              >
                <Text style={styles.dangerBtnText}>Leave Circle</Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>

      {/* Change Animal Avatar Modal */}
      <Modal
        visible={editingTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingTarget(null)}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setEditingTarget(null)}
          />
          <View style={styles.modalCard}>
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.modalScrollContent}
            >
              <Text style={styles.modalTitle}>
                {editingTarget?.kind === 'partner'
                  ? '💕 Choose Partner Avatar'
                  : editingTarget?.kind === 'circle'
                    ? `✨ Avatar for ${editingTarget.name}`
                    : '✨ Choose Friend Circle Avatar'}
              </Text>

              <View style={styles.modalPreviewWrap}>
                <AnimalAvatar
                  animal={draftAvatar.animal}
                  color={draftAvatar.color}
                  groupType={
                    editingTarget?.kind === 'partner' ? 'partner' : 'circle'
                  }
                  size={76}
                  reaction="tap_happy"
                />
                <Text style={styles.modalPreviewName}>
                  {getAnimalMeta(draftAvatar.animal).name}
                </Text>
              </View>

              {!!duplicateNote && (
                <View style={styles.duplicateBanner}>
                  <Text style={styles.duplicateText}>{duplicateNote}</Text>
                </View>
              )}

              <View style={styles.animalGrid}>
                {ANIMAL_LIST.map((animal) => {
                  const selected = draftAvatar.animal === animal.id;
                  const usedByOther =
                    usedByOthersMap.has(animal.id) &&
                    usedByOthersMap.size < ANIMAL_LIST.length;

                  return (
                    <Pressable
                      key={animal.id}
                      onPress={() => handlePickAnimal(animal.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`Select ${animal.name}`}
                      style={[
                        styles.animalCell,
                        selected && {
                          backgroundColor:
                            editingTarget?.kind === 'partner'
                              ? cozyColors.partnerSoft
                              : cozyColors.friendsSoft,
                          borderColor:
                            editingTarget?.kind === 'partner'
                              ? cozyColors.partner
                              : cozyColors.friends,
                        },
                        usedByOther && { opacity: 0.45 },
                      ]}
                    >
                      <AnimalAvatar
                        animal={animal.id}
                        color={animal.defaultColor}
                        groupType={
                          editingTarget?.kind === 'partner' ? 'partner' : 'circle'
                        }
                        size={44}
                        showRing={selected}
                        interactive={false}
                      />
                      <Text style={styles.animalCellLabel} numberOfLines={1}>
                        {animal.shortName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.swatchRow}>
                {PASTEL_AVATAR_COLORS.map((hex) => (
                  <Pressable
                    key={hex}
                    onPress={() =>
                      setDraftAvatar((prev) => ({ ...prev, color: hex }))
                    }
                    style={[
                      styles.swatch,
                      { backgroundColor: hex },
                      draftAvatar.color === hex && styles.swatchSelected,
                    ]}
                  />
                ))}
              </View>

              <View style={styles.modalActions}>
                <Pressable
                  onPress={() => setEditingTarget(null)}
                  style={styles.cancelBtn}
                >
                  <Text style={styles.cancelBtnText}>Cancel</Text>
                </Pressable>
                <Pressable
                  disabled={savingAvatar}
                  onPress={() => void handleSaveAvatar()}
                  style={[
                    styles.saveBtn,
                    {
                      backgroundColor:
                        editingTarget?.kind === 'partner'
                          ? cozyColors.partner
                          : cozyColors.friends,
                      opacity: savingAvatar ? 0.6 : 1,
                    },
                  ]}
                >
                  <Text style={styles.saveBtnText}>
                    {savingAvatar ? 'Saving…' : 'Save Avatar'}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: cozyColors.canvas,
  },
  memberToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 18,
    paddingVertical: 6,
  },
  memberToggleName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: cozyColors.text,
  },
  scrollContent: {
    padding: cozySpacing.md,
    paddingBottom: 36,
    gap: 16,
  },
  title: {
    ...cozyTypography.title,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: cozyColors.textSecondary,
    marginTop: -8,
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
  sectionTitle: {
    ...cozyTypography.sectionTitle,
  },
  sectionSub: {
    fontSize: 12.5,
    fontWeight: '500',
    color: cozyColors.textSecondary,
    marginTop: -6,
  },
  overlayBanner: {
    backgroundColor: cozyColors.warningSoft,
    borderRadius: cozyRadii.md,
    padding: 10,
    borderWidth: 1,
    borderColor: cozyColors.warning,
  },
  overlayBannerText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#9A570C',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  toggleTextCol: {
    flex: 1,
    gap: 2,
  },
  toggleTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  toggleSub: {
    fontSize: 12,
    fontWeight: '500',
    color: cozyColors.textSecondary,
  },
  divider: {
    height: 1,
    backgroundColor: cozyColors.border,
  },
  statusPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: cozyRadii.pill,
    borderWidth: 1,
  },
  statusPillActive: {
    backgroundColor: cozyColors.friendsSoft,
    borderColor: cozyColors.friends,
  },
  statusPillAction: {
    backgroundColor: cozyColors.warningSoft,
    borderColor: cozyColors.warning,
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '800',
  },
  statusPillTextActive: {
    color: cozyColors.friendsDeep,
  },
  statusPillTextAction: {
    color: '#9A570C',
  },
  avatarCardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  avatarChangeBox: {
    width: '48%',
    borderRadius: cozyRadii.md,
    padding: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    gap: 4,
  },
  circlesLeaveList: {
    gap: 8,
  },
  circleLeaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: cozyColors.border,
  },
  circleLeaveEmoji: {
    fontSize: 22,
  },
  circleLeaveName: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
  circleLeaveMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: cozyColors.textSecondary,
  },
  circleLeaveBtn: {
    backgroundColor: cozyColors.dangerSoft,
    borderWidth: 1,
    borderColor: cozyColors.danger,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: cozyRadii.pill,
  },
  circleLeaveBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: cozyColors.dangerDeep,
  },
  avatarChangeLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    color: cozyColors.textSecondary,
    marginTop: 4,
  },
  avatarChangeName: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
  avatarChangeTap: {
    fontSize: 11,
    fontWeight: '700',
    color: cozyColors.textMuted,
  },
  unitSegment: {
    flexDirection: 'row',
    backgroundColor: cozyColors.canvas,
    borderRadius: cozyRadii.pill,
    padding: 4,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 6,
  },
  unitBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: cozyRadii.pill,
    alignItems: 'center',
  },
  unitBtnActive: {
    backgroundColor: cozyColors.surface,
    ...cozyShadows.soft,
  },
  unitBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  unitBtnTextActive: {
    color: cozyColors.text,
    fontWeight: '800',
  },
  pairingShortcuts: {
    flexDirection: 'row',
    gap: 10,
  },
  pairingBtn: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: cozyRadii.md,
    alignItems: 'center',
  },
  pairingBtnText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  dangerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  dangerBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.dangerSoft,
    borderWidth: 1.5,
    borderColor: cozyColors.danger,
    alignItems: 'center',
  },
  dangerBtnFull: {
    width: '100%',
    paddingVertical: 12,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.dangerSoft,
    borderWidth: 1.5,
    borderColor: cozyColors.danger,
    alignItems: 'center',
  },
  dangerBtnDisabled: {
    opacity: 0.4,
  },
  dangerBtnText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: cozyColors.dangerDeep,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: cozyColors.scrim,
    justifyContent: 'center',
    padding: cozySpacing.md,
  },
  modalCard: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: cozySpacing.lg,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    maxHeight: '88%',
    ...cozyShadows.floating,
  },
  modalScrollContent: {
    gap: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: cozyColors.text,
    textAlign: 'center',
  },
  modalPreviewWrap: {
    alignItems: 'center',
    gap: 6,
  },
  modalPreviewName: {
    fontSize: 14.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  duplicateBanner: {
    backgroundColor: cozyColors.warningSoft,
    borderRadius: cozyRadii.sm,
    padding: 9,
    borderWidth: 1,
    borderColor: cozyColors.warning,
  },
  duplicateText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9A570C',
  },
  animalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'flex-start',
  },
  animalCell: {
    width: '23%',
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.canvas,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    gap: 4,
  },
  animalCellLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: cozyColors.text,
  },
  swatchRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 10,
  },
  swatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    ...cozyShadows.soft,
  },
  swatchSelected: {
    borderColor: cozyColors.text,
    borderWidth: 2.5,
    transform: [{ scale: 1.1 }],
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: cozyRadii.md,
    backgroundColor: cozyColors.surfaceMuted,
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  saveBtn: {
    flex: 1.4,
    paddingVertical: 12,
    borderRadius: cozyRadii.md,
    alignItems: 'center',
  },
  saveBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.text,
  },
});
