import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ActivityFeedItem,
  AnimalId,
  AvatarReaction,
  BuzzPattern,
  ConnectionStatus,
  DistanceUnit,
  GroupType,
  LocationSnapshot,
  SpeechBubbleMessage,
  UserProfile,
  UserStatus,
} from '../types/models';
import { getAnimalMeta } from '../constants/animals';
import { QuickStatusPreset } from '../constants/presets';
import { isStatusActive } from '../services/groupService';
import { getActivityMeta } from '../utils/movement';
import {
  cozyColors,
  cozyRadii,
  cozyShadows,
  cozySpacing,
} from '../theme/cozyTheme';
import { AnimalAvatar } from '../components/AnimalAvatar';
import { SpeechBubble } from '../components/SpeechBubble';
import { BuzzBar } from '../components/BuzzBar';
import { QuickStatusRow } from '../components/QuickStatusRow';

export interface DashboardPerson {
  userId: string;
  displayName: string;
  animal: AnimalId;
  color?: string;
  location?: LocationSnapshot | null;
  status?: UserStatus | null;
  reaction?: AvatarReaction;
  speechBubble?: SpeechBubbleMessage | null;
  distanceMeters?: number | null;
  etaText?: string | null;
  speedText?: string | null;
  isStale?: boolean;
}

export interface CircleSummaryItem {
  id: string;
  name: string;
  memberCount: number;
  animal: AnimalId;
  color: string;
}

export interface DashboardScreenProps {
  initialTab?: 'partner' | 'friends';
  onTabChange?: (tab: 'partner' | 'friends') => void;
  groupsLoaded?: boolean;
  hasPartnerGroup?: boolean;
  profile: UserProfile;
  connection: ConnectionStatus;
  partner?: DashboardPerson | null;
  friends: DashboardPerson[];
  circleName?: string | null;
  circles?: CircleSummaryItem[];
  selectedCircleId?: string | null;
  onSelectCircle?: (groupId: string) => void;
  isCircleCreator?: boolean;
  onRemoveCircleMember?: (userId: string) => void | Promise<void>;
  myPartnerStatus?: UserStatus | null;
  myFriendsStatus?: UserStatus | null;
  activityFeed: ActivityFeedItem[];
  lastNormalBuzzAtMs?: number | null;
  onSendBuzz: (
    groupType: GroupType,
    pattern: BuzzPattern,
    target: 'circle' | string[],
  ) => void | Promise<void>;
  onSelectStatusPreset: (
    groupType: GroupType,
    preset: QuickStatusPreset,
  ) => void;
  onSendCustomStatus: (
    groupType: GroupType,
    message: string,
    emoji: string,
  ) => void | Promise<void>;
  onClearStatus?: (groupType: GroupType) => void;
  onOpenDirections?: (lat: number, lng: number, label: string) => void;
  onOpenMapForPerson?: (userId: string) => void;
  onOpenPairing?: (tab: 'partner' | 'friends') => void;
  onAvatarTap?: (groupType: GroupType, userId: string) => void;
}

function formatDistanceLocal(
  meters: number | null | undefined,
  unit: DistanceUnit,
): string {
  if (typeof meters !== 'number' || !Number.isFinite(meters)) {
    return '--';
  }
  if (unit === 'mi') {
    const yards = meters * 1.09361;
    if (yards < 500) return `${Math.round(yards)} yd`;
    return `${(meters / 1609.344).toFixed(1)} mi`;
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (Number.isNaN(diffSec) || diffSec < 45) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

function openGoogleMapsDefault(lat: number, lng: number) {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${lat},${lng}`,
  )}`;
  void Linking.openURL(url);
}

const DashboardScreenInner: React.FC<DashboardScreenProps> = ({
  initialTab = 'partner',
  onTabChange,
  groupsLoaded = true,
  hasPartnerGroup = false,
  profile,
  connection,
  partner = null,
  friends,
  circleName = 'Friend Circle',
  circles = [],
  selectedCircleId = null,
  onSelectCircle,
  isCircleCreator = false,
  onRemoveCircleMember,
  myPartnerStatus = null,
  myFriendsStatus = null,
  activityFeed,
  lastNormalBuzzAtMs = null,
  onSendBuzz,
  onSelectStatusPreset,
  onSendCustomStatus,
  onClearStatus,
  onOpenDirections,
  onOpenMapForPerson,
  onOpenPairing,
  onAvatarTap,
}) => {
  const [activeTab, setActiveTab] = useState<'partner' | 'friends'>(initialTab);
  const [selectedFriendId, setSelectedFriendId] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const selectTab = (next: 'partner' | 'friends') => {
    setActiveTab(next);
    onTabChange?.(next);
  };

  useEffect(() => {
    setSelectedFriendId(null);
  }, [selectedCircleId]);

  const groupType: GroupType = activeTab === 'partner' ? 'partner' : 'circle';
  const activeMyStatus =
    activeTab === 'partner' ? myPartnerStatus : myFriendsStatus;

  const filteredFeed = useMemo(
    () =>
      activityFeed.filter((item) => {
        if (item.groupType !== groupType) return false;
        if (groupType === 'circle' && selectedCircleId) {
          return item.groupId === selectedCircleId;
        }
        return true;
      }),
    [activityFeed, groupType, selectedCircleId],
  );

  const handleDirections = (person: DashboardPerson) => {
    if (!person.location) return;
    if (onOpenDirections) {
      onOpenDirections(
        person.location.lat,
        person.location.lng,
        person.displayName,
      );
      return;
    }
    openGoogleMapsDefault(person.location.lat, person.location.lng);
  };

  const connDotColor =
    !connection.isConnected || connection.networkType === 'none'
      ? cozyColors.warning
      : cozyColors.success;
  const connLabel =
    !connection.isConnected || connection.networkType === 'none'
      ? 'Offline'
      : connection.networkType === 'wifi'
        ? 'Wi-Fi'
        : 'Data';

  const renderPersonCard = (
    person: DashboardPerson,
    cardGroupType: GroupType,
    isHero: boolean,
  ) => {
    const loc = person.location;
    const distanceLabel = formatDistanceLocal(
      person.distanceMeters,
      profile.distanceUnit,
    );
    const isSelectedFriend =
      cardGroupType === 'circle' && selectedFriendId === person.userId;

    const activity = getActivityMeta(loc?.movementState, {
      isStale: person.isStale,
      statusPresetKey: person.status?.presetKey,
      statusEmoji: person.status?.emoji,
    });

    const effectiveReaction: AvatarReaction =
      person.reaction ??
      (activity.state === 'sleeping'
        ? 'sleepy'
        : typeof loc?.batteryLevel === 'number' &&
            loc.batteryLevel <= 15 &&
            !loc.isCharging
          ? 'low_battery'
          : loc?.isCharging
            ? 'charging'
            : activity.state === 'driving'
              ? 'driving'
              : activity.state === 'walking' || activity.state === 'running'
                ? 'walking'
                : 'idle');

    const activePersonStatus =
      person.status && isStatusActive(person.status) ? person.status : null;

    const statusBubble: SpeechBubbleMessage | null =
      person.speechBubble ??
      (activePersonStatus?.message
        ? {
            text: activePersonStatus.message,
            emoji: activePersonStatus.emoji ?? undefined,
            reason: 'status',
            expiresAtMs: Date.now() + 60_000,
          }
        : null);

    const batteryText =
      typeof loc?.batteryLevel === 'number'
        ? `${loc.isCharging ? '⚡' : '🔋'} ${Math.round(loc.batteryLevel)}%`
        : null;

    const metaParts = [
      batteryText,
      `${activity.icon} ${activity.label}`,
      distanceLabel !== '--' ? `📍 ${distanceLabel}` : null,
    ].filter(Boolean);

    const confirmRemoveFriend = () => {
      if (!onRemoveCircleMember) return;
      Alert.alert(
        `Remove ${person.displayName}?`,
        `${person.displayName} will be removed from ${circleName || 'your Friend Circle'} and stop seeing the circle's location.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => void onRemoveCircleMember(person.userId),
          },
        ],
      );
    };

    return (
      <Pressable
        key={person.userId}
        onPress={
          cardGroupType === 'circle'
            ? () =>
                setSelectedFriendId((prev) =>
                  prev === person.userId ? null : person.userId,
                )
            : undefined
        }
        style={[
          styles.personCard,
          isSelectedFriend && styles.friendCardSelected,
        ]}
      >
        {statusBubble && (
          <View style={styles.bubbleWrap}>
            <SpeechBubble
              message={statusBubble}
              groupType={cardGroupType}
              compact
            />
          </View>
        )}

        <View style={styles.personRow}>
          <AnimalAvatar
            animal={person.animal}
            color={person.color}
            groupType={cardGroupType}
            size={isHero ? 68 : 54}
            reaction={effectiveReaction}
            moodEmoji={person.status?.emoji ?? null}
            onTap={() => onAvatarTap?.(cardGroupType, person.userId)}
          />

          <View style={styles.personInfo}>
            <View style={styles.nameRow}>
              <Text style={styles.personName} numberOfLines={1}>
                {person.displayName}
              </Text>
              {isSelectedFriend && (
                <View style={styles.targetPill}>
                  <Text style={styles.targetPillText}>🎯 Buzz target</Text>
                </View>
              )}
              {loc?.updatedAt && (
                <Text style={styles.updatedText}>
                  {formatRelativeTime(loc.updatedAt)}
                </Text>
              )}
            </View>

            <Text style={styles.metaLine} numberOfLines={2}>
              {metaParts.join('  ·  ')}
            </Text>

            <View style={styles.actionChipsRow}>
              <Pressable
                disabled={!loc}
                onPress={() => handleDirections(person)}
                style={[styles.actionChip, !loc && { opacity: 0.4 }]}
              >
                <Text style={styles.actionChipText}>🧭 Directions</Text>
              </Pressable>

              {onOpenMapForPerson && (
                <Pressable
                  onPress={() => onOpenMapForPerson(person.userId)}
                  style={styles.actionChip}
                >
                  <Text style={styles.actionChipText}>🗺️ Map</Text>
                </Pressable>
              )}

              {cardGroupType === 'circle' &&
                isCircleCreator &&
                onRemoveCircleMember && (
                  <Pressable
                    onPress={confirmRemoveFriend}
                    style={[styles.actionChip, styles.removeChip]}
                  >
                    <Text style={styles.removeChipText}>Remove</Text>
                  </Pressable>
                )}
            </View>
          </View>
        </View>
      </Pressable>
    );
  };

  const hasActiveSpace =
    activeTab === 'partner' ? Boolean(partner || hasPartnerGroup) : circles.length > 0;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
        {/* Minimal Top Header */}
        <View style={styles.topBar}>
          <Text style={styles.greeting} numberOfLines={1}>
            Hi, {profile.displayName}
          </Text>

          <View style={styles.connectionPill}>
            <View
              style={[styles.connDot, { backgroundColor: connDotColor }]}
            />
            <Text style={styles.connectionText}>{connLabel}</Text>
          </View>
        </View>

        {/* Clean Segmented Switcher */}
        <View style={styles.segmentWrap}>
          <Pressable
            onPress={() => selectTab('partner')}
            style={[
              styles.segmentBtn,
              activeTab === 'partner' && styles.segmentBtnActive,
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'partner' && { color: cozyColors.partnerDeep },
              ]}
            >
              💕 Partner
            </Text>
          </Pressable>

          <Pressable
            onPress={() => selectTab('friends')}
            style={[
              styles.segmentBtn,
              activeTab === 'friends' && styles.segmentBtnActive,
            ]}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'friends' && { color: cozyColors.friendsDeep },
              ]}
            >
              {circles.length > 1
                ? `✨ Circles (${circles.length})`
                : `✨ Friends${friends.length > 0 ? ` (${friends.length})` : ''}`}
            </Text>
          </Pressable>
        </View>

        {/* Hero Person / Friends List */}
        {!groupsLoaded ? (
          <View style={styles.emptyCard}>
            <ActivityIndicator size="small" color={cozyColors.partner} />
            <Text style={styles.emptySub}>Syncing your spaces…</Text>
          </View>
        ) : activeTab === 'partner' ? (
          partner ? (
            renderPersonCard(partner, 'partner', true)
          ) : hasPartnerGroup ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyEmoji}>💌🐰</Text>
              <Text style={styles.emptyTitle}>Waiting for partner to join</Text>
              <Text style={styles.emptySub}>
                Your private 1-to-1 space is ready! Share your 6-character code
                so your partner appears here.
              </Text>
              {onOpenPairing && (
                <Pressable
                  onPress={() => onOpenPairing('partner')}
                  style={[
                    styles.emptyCta,
                    { backgroundColor: cozyColors.partner },
                  ]}
                >
                  <Text style={styles.emptyCtaText}>Share Invite Code</Text>
                </Pressable>
              )}
            </View>
          ) : (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyEmoji}>🐰💕🐱</Text>
              <Text style={styles.emptyTitle}>Pair with your partner</Text>
              <Text style={styles.emptySub}>
                Share a 6-character code to see each other on the map and float
                on each other&apos;s screen.
              </Text>
              {onOpenPairing && (
                <Pressable
                  onPress={() => onOpenPairing('partner')}
                  style={[
                    styles.emptyCta,
                    { backgroundColor: cozyColors.partner },
                  ]}
                >
                  <Text style={styles.emptyCtaText}>Connect Partner</Text>
                </Pressable>
              )}
            </View>
          )
        ) : circles.length > 0 ? (
          <View style={styles.friendsList}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.circleSwitcherRow}
            >
              {circles.map((c) => {
                const active = c.id === selectedCircleId;
                const animalMeta = getAnimalMeta(c.animal);
                return (
                  <Pressable
                    key={c.id}
                    onPress={() => onSelectCircle?.(c.id)}
                    style={[
                      styles.circlePill,
                      active && styles.circlePillActive,
                    ]}
                  >
                    <Text style={styles.circlePillEmoji}>
                      {animalMeta.emoji}
                    </Text>
                    <Text
                      style={[
                        styles.circlePillName,
                        active && styles.circlePillNameActive,
                      ]}
                      numberOfLines={1}
                    >
                      {c.name}
                    </Text>
                    <Text style={styles.circlePillCount}>{c.memberCount}</Text>
                  </Pressable>
                );
              })}
              {onOpenPairing && (
                <Pressable
                  onPress={() => onOpenPairing('friends')}
                  style={styles.newCirclePill}
                >
                  <Text style={styles.newCirclePillText}>+ New</Text>
                </Pressable>
              )}
            </ScrollView>

            <View style={styles.circleCreatorRow}>
              <Text style={styles.circleCreatorName} numberOfLines={1}>
                {circleName || 'Friend Circle'}
              </Text>
              <View style={styles.circleHeaderActions}>
                {isCircleCreator && (
                  <View style={styles.creatorBadge}>
                    <Text style={styles.creatorBadgeText}>👑 Creator</Text>
                  </View>
                )}
                {onOpenPairing && (
                  <Pressable
                    onPress={() => onOpenPairing('friends')}
                    style={styles.circleInviteMini}
                  >
                    <Text style={styles.circleInviteMiniText}>+ Invite</Text>
                  </Pressable>
                )}
              </View>
            </View>

            {friends.length > 0 ? (
              friends.map((friend) => renderPersonCard(friend, 'circle', false))
            ) : (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyEmoji}>💌🐾</Text>
                <Text style={styles.emptyTitle}>
                  Invite friends to {circleName || 'this circle'}
                </Text>
                <Text style={styles.emptySub}>
                  Share the 6-digit code so friends appear here and activate
                  this circle&apos;s floating animal widget.
                </Text>
                {onOpenPairing && (
                  <Pressable
                    onPress={() => onOpenPairing('friends')}
                    style={[
                      styles.emptyCta,
                      { backgroundColor: cozyColors.friends },
                    ]}
                  >
                    <Text style={styles.emptyCtaText}>Share Invite Code</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        ) : friends.length > 0 ? (
          <View style={styles.friendsList}>
            {isCircleCreator && (
              <View style={styles.circleCreatorRow}>
                <Text style={styles.circleCreatorName} numberOfLines={1}>
                  {circleName || 'Friend Circle'}
                </Text>
                <View style={styles.creatorBadge}>
                  <Text style={styles.creatorBadgeText}>👑 Creator</Text>
                </View>
              </View>
            )}
            {friends.map((friend) => renderPersonCard(friend, 'circle', false))}
          </View>
        ) : (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyEmoji}>🐸✨🦊</Text>
            <Text style={styles.emptyTitle}>Start a Friend Circle</Text>
            <Text style={styles.emptySub}>
              Invite up to 12 friends with their own separate floating avatar.
            </Text>
            {onOpenPairing && (
              <Pressable
                onPress={() => onOpenPairing('friends')}
                style={[
                  styles.emptyCta,
                  { backgroundColor: cozyColors.friends },
                ]}
              >
                <Text style={styles.emptyCtaText}>Create or Join Circle</Text>
              </Pressable>
            )}
          </View>
        )}

        {/* Buzz Controls */}
        {(activeTab === 'partner' ? !!partner : friends.length > 0) && (
          <BuzzBar
            groupType={groupType}
            targetName={
              activeTab === 'partner'
                ? partner?.displayName ?? 'Partner'
                : circleName ?? 'Friend Circle'
            }
            targetUserId={activeTab === 'partner' ? partner?.userId : null}
            circleMembers={
              activeTab === 'friends'
                ? friends.map((f) => ({
                    userId: f.userId,
                    displayName: f.displayName,
                    animal: f.animal,
                  }))
                : []
            }
            selectedRecipientId={selectedFriendId}
            onSelectRecipient={setSelectedFriendId}
            onSendBuzz={(pattern, target) =>
              onSendBuzz(groupType, pattern, target)
            }
            lastNormalBuzzAtMs={lastNormalBuzzAtMs}
          />
        )}

        {/* Airy Quick Status Chips */}
        <QuickStatusRow
          activePresetKey={activeMyStatus?.presetKey ?? null}
          activeMessage={activeMyStatus?.message ?? null}
          activeEmoji={activeMyStatus?.emoji ?? null}
          groupType={groupType}
          contextKey={`${groupType}:${selectedCircleId ?? ''}`}
          disabled={!hasActiveSpace}
          onSelectPreset={(preset) => onSelectStatusPreset(groupType, preset)}
          onSendCustomStatus={(msg, emoji) =>
            onSendCustomStatus(groupType, msg, emoji)
          }
          onClearStatus={
            onClearStatus ? () => onClearStatus(groupType) : undefined
          }
        />

        {/* Collapsible Recent Activity (keeps screen uncluttered) */}
        {filteredFeed.length > 0 && (
          <View style={styles.activitySection}>
            <Pressable
              onPress={() => setShowActivity((v) => !v)}
              style={styles.activityHeader}
            >
              <Text style={styles.activityTitle}>
                Recent ({filteredFeed.length})
              </Text>
              <Text style={styles.activityToggle}>
                {showActivity ? 'Hide' : 'Show'}
              </Text>
            </Pressable>

            {showActivity && (
              <View style={styles.activityList}>
                {filteredFeed.slice(0, 6).map((item) => {
                  const animal = getAnimalMeta(item.actorAnimal);
                  return (
                    <View key={item.id} style={styles.activityRow}>
                      <Text style={styles.activityEmoji}>
                        {item.emoji || animal.emoji}
                      </Text>
                      <Text style={styles.activitySummary} numberOfLines={2}>
                        {item.summary}
                      </Text>
                      <Text style={styles.activityTime}>
                        {formatRelativeTime(item.createdAt)}
                      </Text>
                    </View>
                  );
                })}
              </View>
            )}
          </View>
        )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

export const DashboardScreen = React.memo(DashboardScreenInner);

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: cozyColors.canvas,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: cozySpacing.lg,
    paddingTop: cozySpacing.md,
    paddingBottom: 32,
    gap: 18,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  greeting: {
    fontSize: 24,
    fontWeight: '800',
    color: cozyColors.text,
    letterSpacing: -0.4,
    flex: 1,
  },
  connectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: cozyColors.surface,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: cozyRadii.pill,
    ...cozyShadows.soft,
  },
  connDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  connectionText: {
    fontSize: 12,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: cozyColors.surfaceMuted,
    padding: 4,
    borderRadius: cozyRadii.pill,
  },
  segmentBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: cozyRadii.pill,
  },
  segmentBtnActive: {
    backgroundColor: cozyColors.surface,
    ...cozyShadows.soft,
  },
  segmentText: {
    fontSize: 14,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  personCard: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    padding: 18,
    gap: 12,
    ...cozyShadows.card,
  },
  friendCardSelected: {
    borderWidth: 2,
    borderColor: cozyColors.friends,
  },
  bubbleWrap: {
    alignItems: 'flex-start',
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  personInfo: {
    flex: 1,
    gap: 6,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  personName: {
    fontSize: 19,
    fontWeight: '800',
    color: cozyColors.text,
    flex: 1,
  },
  updatedText: {
    fontSize: 12,
    fontWeight: '600',
    color: cozyColors.textMuted,
  },
  targetPill: {
    backgroundColor: cozyColors.friendsSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: cozyRadii.pill,
  },
  targetPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: cozyColors.friendsDeep,
  },
  metaLine: {
    fontSize: 13,
    fontWeight: '600',
    color: cozyColors.textSecondary,
  },
  actionChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  actionChip: {
    backgroundColor: cozyColors.canvasWarm,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: cozyRadii.pill,
  },
  actionChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: cozyColors.text,
  },
  removeChip: {
    backgroundColor: cozyColors.dangerSoft,
    borderWidth: 1,
    borderColor: cozyColors.danger,
  },
  removeChipText: {
    fontSize: 12,
    fontWeight: '800',
    color: cozyColors.dangerDeep,
  },
  friendsList: {
    gap: 12,
  },
  circleSwitcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  circlePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: cozyColors.surface,
    borderWidth: 1.5,
    borderColor: cozyColors.border,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: cozyRadii.pill,
    ...cozyShadows.soft,
  },
  circlePillActive: {
    backgroundColor: cozyColors.friendsSoft,
    borderColor: cozyColors.friends,
  },
  circlePillEmoji: {
    fontSize: 15,
  },
  circlePillName: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.textSecondary,
    maxWidth: 120,
  },
  circlePillNameActive: {
    color: cozyColors.friendsDeep,
    fontWeight: '800',
  },
  circlePillCount: {
    fontSize: 11,
    fontWeight: '800',
    color: cozyColors.textMuted,
    backgroundColor: cozyColors.canvas,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: cozyRadii.pill,
  },
  newCirclePill: {
    backgroundColor: cozyColors.canvasWarm,
    borderWidth: 1.5,
    borderColor: cozyColors.borderStrong,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: cozyRadii.pill,
  },
  newCirclePillText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: cozyColors.text,
  },
  circleCreatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    gap: 8,
  },
  circleHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  circleInviteMini: {
    backgroundColor: cozyColors.friendsSoft,
    borderWidth: 1,
    borderColor: cozyColors.friends,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: cozyRadii.pill,
  },
  circleInviteMiniText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: cozyColors.friendsDeep,
  },
  circleCreatorName: {
    fontSize: 13.5,
    fontWeight: '800',
    color: cozyColors.textSecondary,
    flex: 1,
  },
  creatorBadge: {
    backgroundColor: cozyColors.butterSoft,
    borderColor: cozyColors.warning,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: cozyRadii.pill,
  },
  creatorBadgeText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#8F5B08',
  },
  emptyCard: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.card,
    paddingVertical: 28,
    paddingHorizontal: 22,
    alignItems: 'center',
    gap: 10,
    ...cozyShadows.card,
  },
  emptyEmoji: {
    fontSize: 36,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: cozyColors.text,
  },
  emptySub: {
    fontSize: 13,
    color: cozyColors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyCta: {
    marginTop: 6,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: cozyRadii.pill,
  },
  emptyCtaText: {
    fontSize: 14,
    fontWeight: '800',
    color: cozyColors.textOnAccent,
  },
  activitySection: {
    backgroundColor: cozyColors.surface,
    borderRadius: cozyRadii.md,
    padding: 14,
    gap: 10,
    ...cozyShadows.soft,
  },
  activityHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  activityTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.textSecondary,
  },
  activityToggle: {
    fontSize: 13,
    fontWeight: '700',
    color: cozyColors.partnerDeep,
  },
  activityList: {
    gap: 10,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  activityEmoji: {
    fontSize: 16,
  },
  activitySummary: {
    flex: 1,
    fontSize: 13,
    color: cozyColors.text,
  },
  activityTime: {
    fontSize: 11,
    fontWeight: '600',
    color: cozyColors.textMuted,
  },
});
