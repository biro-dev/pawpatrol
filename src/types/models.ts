export type AnimalId =
  | 'bunny'
  | 'cat'
  | 'shiba'
  | 'bear'
  | 'duck'
  | 'frog'
  | 'fox'
  | 'panda'
  | 'cow'
  | 'dragon';

export type GroupType = 'partner' | 'circle';

export type MovementState =
  | 'stationary'
  | 'walking'
  | 'running'
  | 'driving'
  | 'sleeping'
  | 'using_phone'
  | 'gaming';

export type BuzzPattern = 'short' | 'double' | 'heartbeat' | 'sos';

export type DistanceUnit = 'km' | 'mi';

export interface AvatarConfig {
  animal: AnimalId;
  color: string;
}

export interface UserProfile {
  id: string;
  displayName: string;
  partnerAvatar: AvatarConfig;
  friendAvatar: AvatarConfig;
  floatingPartnerEnabled: boolean;
  floatingFriendsEnabled: boolean;
  pushToken: string | null;
  shareWithPartner: boolean;
  shareWithFriends: boolean;
  distanceUnit: DistanceUnit;
  createdAt: string;
}

export interface Group {
  id: string;
  type: GroupType;
  name: string | null;
  maxMembers: number;
  createdBy?: string | null;
  createdAt: string;
}

export interface GroupMember {
  groupId: string;
  userId: string;
  joinedAt: string;
  avatarAnimal?: AnimalId | null;
  avatarColor?: string | null;
  profile?: UserProfile;
}

export interface InviteCode {
  code: string;
  groupId: string;
  type: GroupType;
  expiresAt: string;
  used: boolean;
}

export interface LocationSnapshot {
  groupId: string;
  userId: string;
  lat: number;
  lng: number;
  accuracy: number;
  speedMps: number | null;
  movementState: MovementState;
  batteryLevel: number; // 0..100
  isCharging: boolean;
  updatedAt: string;
}

export interface UserStatus {
  groupId: string;
  userId: string;
  presetKey: string | null;
  emoji: string | null;
  message: string | null; // max 80 chars
  expiresAt: string;
  updatedAt: string;
}

export interface BuzzEvent {
  id: string;
  groupId: string;
  fromUserId: string;
  toUserIds: string[];
  pattern: BuzzPattern;
  message?: string | null;
  createdAt: string;
}

export interface SavedPlace {
  id: string;
  groupId: string;
  name: string;
  icon: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  alertsEnabled: boolean;
  createdBy: string;
  createdAt: string;
}

export interface PlaceEvent {
  id: string;
  placeId: string;
  groupId: string;
  userId: string;
  eventType: 'enter' | 'exit';
  createdAt: string;
}

export type AvatarReaction =
  | 'idle'
  | 'sleepy'
  | 'walking'
  | 'running'
  | 'driving'
  | 'gaming'
  | 'using_phone'
  | 'working'
  | 'love'
  | 'sad'
  | 'angry'
  | 'shy'
  | 'low_battery'
  | 'charging'
  | 'buzzed'
  | 'sos'
  | 'tap_happy';

export interface SpeechBubbleMessage {
  text: string;
  emoji?: string;
  reason: 'buzz' | 'proximity' | 'status' | 'place';
  expiresAtMs: number;
}

export interface FloatingBubbleState {
  bubbleType: GroupType; // 'partner' | 'circle'
  /** Unique widget key (e.g. 'partner' or 'circle:<groupId>') for independent multi-circle widgets. */
  bubbleId?: string;
  visible: boolean;
  animal: AnimalId;
  accentColor: string;
  label: string;
  memberCount?: number;
  batteryLevel: number | null;
  isCharging: boolean;
  moodEmoji: string | null;
  reaction: AvatarReaction;
  speechText: string | null;
  speechDurationMs?: number;
  /** Partner-only persistent cloud thought bubble displaying partner's active status. */
  thoughtText?: string | null;
}

export interface ConnectionStatus {
  isConnected: boolean;
  networkType: 'wifi' | 'cellular' | 'none' | 'unknown';
  queuedCount: number;
}

export interface ActivityFeedItem {
  id: string;
  groupId: string;
  groupType: GroupType;
  kind: 'buzz' | 'status' | 'place_enter' | 'place_exit' | 'proximity';
  actorName: string;
  actorAnimal: AnimalId;
  summary: string;
  emoji: string;
  createdAt: string;
}
